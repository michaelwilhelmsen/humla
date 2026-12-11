import CoreML
import DiarizeCore
import FluidAudio
import Foundation

// On-device Parakeet TDT transcription.
//
//   speaker-diarize asr-status|asr-download|asr-delete --model <id> [--models-dir <path>]
//   speaker-diarize asr-serve --model <id> [--models-dir <path>]
//
// `asr-serve` loads the model once, prints {"event":"ready","load_ms":N}, then answers
// one stdin request line {"id":N,"wav":"/abs.wav","language":"nn"} at a time with
// {"id":N,"text":…,"words":[{"text","start_ms","end_ms"}],"ms":N} or {"id":N,"error":…}.
// It exits on stdin EOF and when the app that launched it is gone.

func asrModelId() -> AsrModelId {
    guard let i = args.firstIndex(of: "--model"), i + 1 < args.count,
          let id = AsrModelId(rawValue: args[i + 1])
    else {
        writeStderr(
            "usage: speaker-diarize asr-status|asr-download|asr-delete|asr-serve --model "
                + AsrModelId.allCases.map(\.rawValue).joined(separator: "|")
                + " [--models-dir <path>]"
        )
        exit(2)
    }
    return id
}

func asrModelsRoot() -> URL {
    if let i = args.firstIndex(of: "--models-dir"), i + 1 < args.count {
        return URL(fileURLWithPath: args[i + 1], isDirectory: true)
    }
    return fluidAudioModelsRoot()
}

func asrFilesPresent(_ id: AsrModelId, in dir: URL) -> Bool {
    id.spec.filesPresent { FileManager.default.fileExists(atPath: dir.appendingPathComponent($0).path) }
}

// MARK: - Status / delete

func runAsrStatus(_ id: AsrModelId) {
    let dir = id.directory(in: asrModelsRoot())
    writeStatus(downloaded: asrFilesPresent(id, in: dir), dir: dir)
}

func runAsrDelete(_ id: AsrModelId) {
    let dir = id.directory(in: asrModelsRoot())
    if FileManager.default.fileExists(atPath: dir.path) {
        try? FileManager.default.removeItem(at: dir)
    }
    writeStdout(["deleted": true, "path": dir.path])
}

// MARK: - Download

func runAsrDownload(_ id: AsrModelId) async -> Int32 {
    protocolOut = takeStdoutForProtocol()
    let dir = id.directory(in: asrModelsRoot())
    do {
        switch id {
        case .pianissimoNo: try await downloadPianissimo(to: dir)
        case .parakeetV3:
            try await AsrModels.download(to: dir, version: .v3, progressHandler: forwardDownloadProgress)
        }
        guard asrFilesPresent(id, in: dir) else {
            throw AsrModelsError.downloadFailed("files missing after download in \(dir.path)")
        }
        // The first Neural Engine load compiles the model for this Mac; one
        // inference here keeps that out of the first recording.
        writeProgress(fraction: 0, phase: "warming")
        let loaded = try await loadAsr(id, from: dir)
        _ = try await transcribe(
            [Float](repeating: 0, count: 16_000), with: loaded, language: nil)
        writeStdout(["event": "done"])
        return 0
    } catch {
        writeDownloadFailure(error, filesOnDisk: asrFilesPresent(id, in: dir))
        return 1
    }
}

/// FluidAudio's downloader only fetches repos its `Repo` enum names, so for this
/// process Parakeet v3's path points at Klang's repo and revision. Each bundle is
/// fetched as its own subdirectory, which leaves the repo's other folders alone.
func downloadPianissimo(to dir: URL) async throws {
    let spec = AsrModelId.pianissimoNo.spec
    guard let revision = spec.revision else { return }
    let stand = Repo.parakeetV3
    ModelRegistry.repoOverrides = [stand.remotePath: spec.repo]
    ModelRegistry.revisionOverrides = [stand.remotePath: revision]
    defer {
        ModelRegistry.repoOverrides = [:]
        ModelRegistry.revisionOverrides = [:]
    }
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

    let weights = spec.downloadWeights
    var done = 0.0
    for name in spec.files {
        if !FileManager.default.fileExists(atPath: dir.appendingPathComponent(name).path) {
            let url = try ModelRegistry.resolveModel(spec.repo, name, revision: revision)
            let data = try await ModelHub.fetchFile(from: url, description: name)
            try data.write(to: dir.appendingPathComponent(name), options: .atomic)
        }
        done += weights[name] ?? 0
        writeProgress(fraction: done, phase: "downloading")
    }
    for bundle in spec.bundles {
        let weight = weights[bundle] ?? 0
        let base = done
        try await ModelHub.download(
            stand, subdirectory: bundle, to: dir,
            progressHandler: { progress in
                var phase = "downloading"
                if case .listing = progress.phase { phase = "listing" }
                writeProgress(fraction: min(1, base + weight * progress.fractionCompleted), phase: phase)
            })
        done += weight
    }
}

// MARK: - Loading and transcribing

struct LoadedAsr {
    let id: AsrModelId
    let manager: AsrManager
    let prompted: PromptedEncoder?
}

func loadAsr(_ id: AsrModelId, from dir: URL) async throws -> LoadedAsr {
    var models = try AsrModels.loadLocal(from: dir, version: .v3)
    var prompted: PromptedEncoder? = nil
    if id.promptIndex(language: nil) != nil, let encoder = models.encoder {
        let config = MLModelConfiguration()
        config.computeUnits = .cpuAndNeuralEngine
        let prompt = try MLModel(
            contentsOf: dir.appendingPathComponent("Prompt.mlmodelc"), configuration: config)
        let wrapper = PromptedEncoder(encoder: encoder, prompt: prompt)
        prompted = wrapper
        models = AsrModels(
            encoder: wrapper,
            preprocessor: models.preprocessor,
            decoder: models.decoder,
            joint: models.joint,
            ctcHead: models.ctcHead,
            configuration: models.configuration,
            vocabulary: models.vocabulary,
            version: models.version
        )
    }
    let manager = AsrManager()
    try await manager.loadModels(models)
    return LoadedAsr(id: id, manager: manager, prompted: prompted)
}

/// A fresh decoder state per call, so nothing carries from one chunk to the next.
func transcribe(_ samples: [Float], with loaded: LoadedAsr, language: String?) async throws
    -> (text: String, words: [AsrWord])
{
    guard samples.count >= ASRConstants.minimumRequiredSamples(forSampleRate: 16_000) else {
        return ("", [])
    }
    if let prompted = loaded.prompted, let index = loaded.id.promptIndex(language: language) {
        prompted.promptIndex = index
    }
    var state = try TdtDecoderState()
    let result = try await loaded.manager.transcribe(samples, decoderState: &state)
    let tokens = (result.tokenTimings ?? []).map {
        AsrToken(text: $0.token, start: $0.startTime, end: $0.endTime)
    }
    return (result.text, assembleWords(tokens))
}

/// Pianissimo's encoder bakes Bokmål into its output head. `Prompt.mlmodelc`
/// recomputes that head from `encoder_states` for any row of the prompt table,
/// so this stands in for the encoder and swaps its `encoder` output.
final class PromptedEncoder: MLModel, @unchecked Sendable {
    private let encoder: MLModel
    private let prompt: MLModel
    private let lock = NSLock()
    private var index: Int32 = 103

    init(encoder: MLModel, prompt: MLModel) {
        self.encoder = encoder
        self.prompt = prompt
        super.init()
    }

    var promptIndex: Int32 {
        get { lock.withLock { index } }
        set { lock.withLock { index = newValue } }
    }

    override var modelDescription: MLModelDescription { encoder.modelDescription }
    override var configuration: MLModelConfiguration { encoder.configuration }

    override func prediction(from input: MLFeatureProvider) throws -> MLFeatureProvider {
        try prompted(encoder.prediction(from: input))
    }

    override func prediction(from input: MLFeatureProvider, options: MLPredictionOptions) throws
        -> MLFeatureProvider
    {
        try prompted(encoder.prediction(from: input, options: options))
    }

    /// What CoreML's `prediction(from:options:) async` calls through to.
    override func __prediction(
        fromFeatures input: MLFeatureProvider,
        options: MLPredictionOptions,
        completionHandler: @escaping (MLFeatureProvider?, Error?) -> Void
    ) {
        encoder.__prediction(fromFeatures: input, options: options) { output, error in
            guard let output else {
                completionHandler(nil, error ?? ASRError.processingFailed("encoder returned nothing"))
                return
            }
            do {
                completionHandler(try self.prompted(output), nil)
            } catch {
                completionHandler(nil, error)
            }
        }
    }

    private func prompted(_ output: MLFeatureProvider) throws -> MLFeatureProvider {
        guard let states = output.featureValue(for: "encoder_states") else {
            throw ASRError.processingFailed("encoder has no encoder_states output for the prompt")
        }
        let row = try MLMultiArray(shape: [1], dataType: .int32)
        row[0] = NSNumber(value: promptIndex)
        let head = try prompt.prediction(
            from: MLDictionaryFeatureProvider(dictionary: [
                "encoder_states": states,
                "prompt_index": MLFeatureValue(multiArray: row),
            ]))
        guard let encoded = head.featureValue(for: "encoder") else {
            throw ASRError.processingFailed("prompt model has no encoder output")
        }
        var features: [String: MLFeatureValue] = [:]
        for name in output.featureNames {
            features[name] = output.featureValue(for: name)
        }
        features["encoder"] = encoded
        return try MLDictionaryFeatureProvider(dictionary: features)
    }
}

// MARK: - Serve

/// Protocol lines go to the original stdout; anything else that prints, FluidAudio
/// and CoreML included, lands on stderr.
func takeStdoutForProtocol() -> FileHandle {
    fflush(stdout)
    let saved = dup(STDOUT_FILENO)
    dup2(STDERR_FILENO, STDOUT_FILENO)
    return FileHandle(fileDescriptor: saved, closeOnDealloc: true)
}

func startParentWatchdog() {
    let original = getppid()
    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "parent.watchdog"))
    timer.schedule(deadline: .now() + 2, repeating: 2)
    timer.setEventHandler {
        if launcherGone(original: original, current: getppid()) {
            writeStderr("asr-serve: launcher gone, exiting")
            exit(0)
        }
    }
    timer.resume()
    parentWatchdogTimer = timer
}

var parentWatchdogTimer: DispatchSourceTimer?

func elapsedMs(since start: DispatchTime) -> Int {
    Int((DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000)
}

func runBlocking<T>(_ body: @escaping () async -> T) -> T {
    let done = DispatchSemaphore(value: 0)
    var value: T?
    Task {
        value = await body()
        done.signal()
    }
    done.wait()
    return value!
}

func runAsrServe(_ id: AsrModelId) -> Int32 {
    let out = takeStdoutForProtocol()
    protocolOut = out
    func send(_ line: String) {
        out.write(Data((line + "\n").utf8))
    }
    startParentWatchdog()

    let dir = id.directory(in: asrModelsRoot())
    guard asrFilesPresent(id, in: dir) else {
        let message = "\(id.rawValue) model not downloaded"
        send(AsrServeEvent.failed(message))
        writeError(message)
        return 1
    }
    let loadStart = DispatchTime.now()
    let loaded: Result<LoadedAsr, Error> = runBlocking {
        do { return .success(try await loadAsr(id, from: dir)) } catch { return .failure(error) }
    }
    guard case .success(let asr) = loaded else {
        if case .failure(let error) = loaded {
            send(AsrServeEvent.failed(error.localizedDescription))
            writeError(error)
        }
        return 1
    }
    send(AsrServeEvent.ready(loadMs: elapsedMs(since: loadStart)))

    while let line = readLine(strippingNewline: true) {
        if line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
        let start = DispatchTime.now()
        let answer: AsrAnswer
        switch AsrRequest.parse(line) {
        case .failure(let refusal):
            answer = .error(id: refusal.id, message: refusal.message)
        case .success(let request):
            answer = runBlocking {
                guard FileManager.default.fileExists(atPath: request.wav) else {
                    return .error(id: request.id, message: "wav not found: \(request.wav)")
                }
                do {
                    let samples = try AudioConverter().resampleAudioFile(path: request.wav)
                    let (text, words) = try await transcribe(samples, with: asr, language: request.language)
                    return .transcript(id: request.id, text: text, words: words, ms: elapsedMs(since: start))
                } catch {
                    return .error(id: request.id, message: error.localizedDescription)
                }
            }
        }
        if case .error(let id, let message) = answer {
            writeError("asr request \(id.map(String.init) ?? "null"): \(message)")
        }
        send(answer.jsonLine())
    }
    return 0
}

enum AsrServeEvent {
    static func ready(loadMs: Int) -> String {
        #"{"event":"ready","load_ms":\#(loadMs)}"#
    }

    static func failed(_ message: String) -> String {
        let flat = message.split(whereSeparator: \.isNewline).joined(separator: " ")
        let data = (try? JSONSerialization.data(
            withJSONObject: ["event": "failed", "error": flat], options: [.withoutEscapingSlashes]))
            ?? Data(#"{"event":"failed","error":"model failed to load"}"#.utf8)
        return String(decoding: data, as: UTF8.self)
    }
}
