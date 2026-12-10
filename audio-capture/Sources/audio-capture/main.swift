import Foundation
import AppKit
import AVFoundation
import CaptureCore
import CoreAudio
import ScreenCaptureKit
import CoreMedia
import CoreGraphics
import IOKit.pwr_mgt

// The monitor runs as long as Humla does and needs no window-server connection.
if CommandLine.arguments.dropFirst().first == "monitor" {
    runMonitor(reportUnknown: CommandLine.arguments.contains("--report-unknown"))
}

// Hide the sidecar from the Dock and menu bar. ScreenCaptureKit and
// AVAudioEngine pull in AppKit transitively, which by default registers the
// process as a regular foreground app (Dock icon, menu bar). `.prohibited`
// makes it a true background helper. Must run before any AppKit API touches
// process activation state, so it goes at the top of main.
NSApplication.shared.setActivationPolicy(.prohibited)

// MARK: - Mode dispatch

let allArgs = CommandLine.arguments

func micStatusString() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not_determined"
    @unknown default: return "unknown"
    }
}

func screenStatusString() -> String {
    // Some unsigned/dev binaries can have CGPreflightScreenCaptureAccess block
    // indefinitely on TCC lookup. Race it against a short watchdog so `status`
    // never hangs and the permissions UI stays responsive.
    let sema = DispatchSemaphore(value: 0)
    var result = "unknown"
    DispatchQueue.global(qos: .userInitiated).async {
        let granted = CGPreflightScreenCaptureAccess()
        result = granted ? "granted" : "denied"
        sema.signal()
    }
    if sema.wait(timeout: .now() + .milliseconds(800)) == .timedOut {
        return "unknown"
    }
    return result
}

// The System Audio Recording permission a process tap needs (macOS 14.2+).
// macOS has no public call to read or request it, so these go through TCC's
// own `TCCAccessPreflight` / `TCCAccessRequest`, loaded at runtime.
enum SystemAudioPermission {
    private typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    private typealias Request = @convention(c) (CFString, CFDictionary?, @escaping (Bool) -> Void) -> Void
    private static let service = "kTCCServiceAudioCapture" as CFString
    private static let tcc = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

    /// "granted", "denied", "not_determined", "unsupported" before macOS 14.2,
    /// or "unknown" when TCC's functions can't be loaded.
    static func status() -> String {
        guard #available(macOS 14.2, *) else { return "unsupported" }
        guard let sym = dlsym(tcc, "TCCAccessPreflight") else { return "unknown" }
        switch unsafeBitCast(sym, to: Preflight.self)(service, nil) {
        case 0: return "granted"
        case 1: return "denied"
        default: return "not_determined"
        }
    }

    static func request(_ done: @escaping (Bool) -> Void) {
        guard #available(macOS 14.2, *), let sym = dlsym(tcc, "TCCAccessRequest") else {
            done(false)
            return
        }
        unsafeBitCast(sym, to: Request.self)(service, nil, done)
    }
}

func printJSON(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let s = String(data: data, encoding: .utf8) {
        print(s)
        fflush(stdout)
    }
}

if allArgs.count >= 2 {
    switch allArgs[1] {
    case "status":
        printJSON([
            "microphone": micStatusString(),
            "screen": screenStatusString(),
            "systemAudio": SystemAudioPermission.status(),
        ])
        exit(0)
    case "request-system-audio":
        SystemAudioPermission.request { granted in
            printJSON(["systemAudio": granted ? "granted" : "denied"])
            exit(granted ? 0 : 1)
        }
        RunLoop.main.run()
        exit(1) // unreachable
    case "request-microphone":
        AVCaptureDevice.requestAccess(for: .audio) { granted in
            printJSON(["microphone": granted ? "granted" : "denied"])
            exit(granted ? 0 : 1)
        }
        RunLoop.main.run()
        exit(1) // unreachable
    case "request-screen":
        // CGRequestScreenCaptureAccess returns true if already granted; otherwise it adds
        // the app to the privacy pane and returns false. The user must enable it manually
        // and the app must be relaunched for the new permission to take effect.
        let ok = CGRequestScreenCaptureAccess()
        printJSON(["screen": ok ? "granted" : "denied"])
        exit(ok ? 0 : 1)
    default:
        break
    }
}

// MARK: - Args (recording mode)

var outDir = FileManager.default.temporaryDirectory
let args = CommandLine.arguments
if let i = args.firstIndex(of: "--out"), i + 1 < args.count {
    outDir = URL(fileURLWithPath: args[i + 1])
}
try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true, attributes: nil)

// Import mode: `--import <file>`. Instead of live-capturing mic + system audio,
// decode an existing file, resample it to the target format, and replay it
// through the SAME VAD ChunkWriter + FullRecordingWriter used for the mic
// stream — emitting the identical `chunk` / `full_recording` / `stopped`
// events. The Rust side then reuses its whole recording pipeline unchanged
// (transcribe fan-out → mic-only diarize). A one-shot replay: no AVAudioEngine,
// no ScreenCaptureKit, no heartbeat / pause / watchdog / signal handlers.
let importPath: String? = {
    guard let i = args.firstIndex(of: "--import"), i + 1 < args.count else { return nil }
    return args[i + 1]
}()
let isImport = importPath != nil

// MARK: - Power assertion (#180)
//
// Idle system sleep only, never display sleep. Held by this process so the OS
// releases it on any exit path, SIGKILL included. Taken once a stream actually
// captures, so a denied mic doesn't hold the machine awake for nothing.
let keepAwake = !isImport && args.contains("--keep-awake")
let sleepAssertionLock = NSLock()
var sleepAssertion: IOPMAssertionID = 0

func holdSystemAwake() {
    guard keepAwake else { return }
    sleepAssertionLock.lock()
    defer { sleepAssertionLock.unlock() }
    if sleepAssertion != 0 { return }
    var id: IOPMAssertionID = 0
    let rc = IOPMAssertionCreateWithName(
        kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
        IOPMAssertionLevel(kIOPMAssertionLevelOn),
        "Humla is recording a meeting" as CFString,
        &id
    )
    if rc == kIOReturnSuccess {
        sleepAssertion = id
    } else {
        FileHandle.standardError.write(Data("power: assertion failed (\(rc))\n".utf8))
    }
}

func releaseSystemAwake() {
    sleepAssertionLock.lock()
    defer { sleepAssertionLock.unlock() }
    if sleepAssertion != 0 {
        IOPMAssertionRelease(sleepAssertion)
        sleepAssertion = 0
    }
}

// MARK: - JSON event emitter (stdout)

let stdoutLock = NSLock()
func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj),
          let line = String(data: data, encoding: .utf8) else { return }
    stdoutLock.lock()
    print(line)
    fflush(stdout)
    stdoutLock.unlock()
}

/// An error event. The app renders `code` in its own language and logs the
/// English `message`. `detail` (a system error's text) and `file` (a name the
/// user chose) are spliced in as they came.
func emitError(_ code: String, _ msg: String, detail: String? = nil, file: String? = nil) {
    var payload: [String: Any] = ["event": "error", "code": code, "message": msg]
    if let detail { payload["detail"] = detail }
    if let file { payload["file"] = file }
    emit(payload)
}

// MARK: - Target format: 16 kHz mono Float32 (in memory) → Int16 WAV on disk

let targetSampleRate: Double = placementRate
let targetFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32,
    sampleRate: targetSampleRate,
    channels: 1,
    interleaved: false
)!
let writeSettings: [String: Any] = [
    AVFormatIDKey: kAudioFormatLinearPCM,
    AVSampleRateKey: targetSampleRate,
    AVNumberOfChannelsKey: 1,
    AVLinearPCMBitDepthKey: 16,
    AVLinearPCMIsFloatKey: false,
    AVLinearPCMIsBigEndianKey: false,
]

// MARK: - Chunk writer (per source)

// One ChunkWriter per source (mic / sys). Each writes its own VAD-bounded
// chunk WAVs and tags every emitted event with the `source` so the Rust side
// can route transcribes and label the final transcript ("You" for mic, the
// diarized speaker IDs for system). Filenames are prefixed by source so the
// two writers can share the same temp dir without colliding.
final class ChunkWriter {
    private let source: String
    private let dir: URL
    private let minFrames: AVAudioFrameCount
    private let maxFrames: AVAudioFrameCount
    private let vadSilenceFrames: AVAudioFrameCount
    private let silenceThreshold: Float = 0.005   // chunk-level: below this we drop the chunk
    private let vadFrameThreshold: Float = 0.008  // per-buffer peak: above this counts as voice
    private var index: Int = 0
    private var file: AVAudioFile?
    private var url: URL?
    private var written: AVAudioFrameCount = 0
    private var chunkPeak: Float = 0
    private var silentRun: AVAudioFrameCount = 0
    // Frames written across all chunks: each chunk's `start_ms` counts from
    // the capture's epoch, frame 0 of both streams' WAVs.
    private var totalFramesWritten: AVAudioFrameCount = 0
    private var chunkStartFrames: AVAudioFrameCount = 0
    private let queue: DispatchQueue
    // Set by `close()`. A later buffer would start a chunk after `stopped`,
    // which the parent never reads. See `FullRecordingWriter.closed`.
    private var closed = false

    init(source: String, dir: URL, minSeconds: Double, maxSeconds: Double, vadSilenceMs: Double) {
        self.source = source
        self.dir = dir
        self.minFrames = AVAudioFrameCount(minSeconds * targetSampleRate)
        self.maxFrames = AVAudioFrameCount(maxSeconds * targetSampleRate)
        self.vadSilenceFrames = AVAudioFrameCount((vadSilenceMs / 1000.0) * targetSampleRate)
        self.queue = DispatchQueue(label: "chunk.writer.\(source)")
    }

    func write(_ buffer: AVAudioPCMBuffer) {
        queue.sync {
            if closed { return }
            do {
                if file == nil { try openNext() }
                try file!.write(from: buffer)
                written += buffer.frameLength
                totalFramesWritten += buffer.frameLength

                // Per-buffer peak feeds both the chunk-level peak (used for the
                // silence-drop on close) and the silent-run counter (used by
                // the VAD rotation trigger).
                var bufPeak: Float = 0
                if let chans = buffer.floatChannelData {
                    let n = Int(buffer.frameLength)
                    for i in 0..<n {
                        let v = abs(chans[0][i])
                        if v > bufPeak { bufPeak = v }
                    }
                }
                if bufPeak > chunkPeak { chunkPeak = bufPeak }
                if bufPeak < vadFrameThreshold {
                    silentRun += buffer.frameLength
                } else {
                    silentRun = 0
                }

                // Rotate on whichever fires first:
                //  - hard cap (maxFrames) so a continuous monologue still gets
                //    transcribed periodically and the trailing-context prompt
                //    stays fresh on the consuming side.
                //  - VAD pause detected, but only after the chunk reached
                //    minFrames so we don't emit micro-chunks that lose context.
                let vadRotate = written >= minFrames && silentRun >= vadSilenceFrames
                if written >= maxFrames || vadRotate {
                    try rotate()
                }
            } catch {
                emitError("chunk_write_failed", "\(source) write: \(error.localizedDescription)", detail: error.localizedDescription)
            }
        }
    }

    func close() {
        queue.sync {
            closed = true
            if let u = url, written > 0 {
                file = nil
                if chunkPeak >= silenceThreshold {
                    let startMs = Int(Double(chunkStartFrames) / targetSampleRate * 1000.0)
                    emit([
                        "event": "chunk",
                        "source": source,
                        "path": u.path,
                        "start_ms": startMs,
                    ])
                    stats.lock.lock(); stats.chunks += 1; stats.lock.unlock()
                } else {
                    try? FileManager.default.removeItem(at: u)
                }
            }
            file = nil
            url = nil
            written = 0
            chunkPeak = 0
            silentRun = 0
        }
    }

    private func openNext() throws {
        index += 1
        let u = dir.appendingPathComponent(String(format: "%@-chunk-%04d.wav", source, index))
        url = u
        file = try AVAudioFile(forWriting: u, settings: writeSettings)
        written = 0
        chunkStartFrames = totalFramesWritten
    }

    private func rotate() throws {
        guard let u = url else { return }
        file = nil
        if chunkPeak >= silenceThreshold {
            let startMs = Int(Double(chunkStartFrames) / targetSampleRate * 1000.0)
            emit([
                "event": "chunk",
                "source": source,
                "path": u.path,
                "start_ms": startMs,
            ])
            stats.lock.lock(); stats.chunks += 1; stats.lock.unlock()
        } else {
            try? FileManager.default.removeItem(at: u)
        }
        chunkPeak = 0
        silentRun = 0
        try openNext()
    }
}

// Tuned to keep VAD as the primary boundary picker, with the max only as
// a safety net:
//   - minSeconds 1.0 lets short utterances flush quickly.
//   - maxSeconds 15.0 — high enough that an 8 s monologue doesn't cap
//     mid-word ("mistenkte" → "mistred"). Whisper actually transcribes
//     longer chunks more accurately because it sees more context, so we
//     prefer letting VAD pick the boundary even if that's a bit slower.
//   - vadSilenceMs 500 catches sentence-end pauses without triggering on
//     normal between-word stops (which are typically 100–300 ms).
let micWriter = ChunkWriter(source: "mic", dir: outDir, minSeconds: 1.0, maxSeconds: 15.0, vadSilenceMs: 500.0)
let sysWriter = ChunkWriter(source: "sys", dir: outDir, minSeconds: 1.0, maxSeconds: 15.0, vadSilenceMs: 500.0)

// MARK: - Full-recording writer (per source)

// Parallel writer that captures every received frame into a single WAV for
// the duration of the recording. Each source gets its own full.wav (so the
// post-stop diarizer can treat them as independent streams: in-person calls
// produce only mic_full.wav and run multi-speaker diarize there; remote
// calls produce both files and run "mic = You, sys = diarize speakers").
// ~58 MB per 30-min meeting at 16 kHz mono 16-bit per source.
final class FullRecordingWriter {
    private let source: String
    private let dir: URL
    private var file: AVAudioFile?
    private var url: URL?
    private var written: AVAudioFrameCount = 0
    private let queue: DispatchQueue
    // Buffers still arrive after `close()`: shutdown closes the writers before
    // it awaits `stopCapture()`, and ScreenCaptureKit delivers until that
    // returns. Opening the file again would replace the recording
    // `full_recording` just reported, so they are dropped, and counted.
    private var closed = false
    private var writesAfterClose = 0

    init(source: String, dir: URL) {
        self.source = source
        self.dir = dir
        self.queue = DispatchQueue(label: "full.writer.\(source)")
    }

    /// Whether `buffer` reached the file: false once closed, or if the write failed.
    @discardableResult
    func write(_ buffer: AVAudioPCMBuffer) -> Bool {
        queue.sync {
            if closed {
                writesAfterClose += 1
                // Said here as well as in `shutdown`, whose tally is lost if the
                // process dies first: once the parent stops reading stdout at
                // `stopped`, the next heartbeat raises SIGPIPE.
                if writesAfterClose == 1 {
                    FileHandle.standardError.write(Data(
                        "capture timing: a \(source) buffer reached the full-recording writer after it closed; dropped, with any after it\n".utf8
                    ))
                }
                return false
            }
            do {
                if file == nil {
                    let u = dir.appendingPathComponent("\(source)-full.wav")
                    url = u
                    file = try AVAudioFile(forWriting: u, settings: writeSettings)
                }
                try file!.write(from: buffer)
                written += buffer.frameLength
                return true
            } catch {
                emitError("recording_write_failed", "\(source) full write: \(error.localizedDescription)", detail: error.localizedDescription)
                return false
            }
        }
    }

    /// See `writesAfterClose`.
    func lateWriteCount() -> Int {
        queue.sync { writesAfterClose }
    }

    func close() {
        queue.sync {
            closed = true
            file = nil
            if let u = url, written > 0 {
                let durationMs = Int(Double(written) / targetSampleRate * 1000.0)
                emit([
                    "event": "full_recording",
                    "source": source,
                    "path": u.path,
                    "duration_ms": durationMs,
                ])
            }
            url = nil
            written = 0
        }
    }
}

let micFullWriter = FullRecordingWriter(source: "mic", dir: outDir)
let sysFullWriter = FullRecordingWriter(source: "sys", dir: outDir)

// MARK: - Stats (diagnostics)

final class Stats {
    let lock = NSLock()
    var micFrames: Int = 0
    var sysFrames: Int = 0
    var chunks: Int = 0
    var micPeak: Float = 0
    var sysPeak: Float = 0
}
let stats = Stats()

func recordMicStats(samples: [Float]) {
    let peak = samples.reduce(0 as Float) { max($0, abs($1)) }
    stats.lock.lock()
    stats.micFrames += samples.count
    if peak > stats.micPeak { stats.micPeak = peak }
    stats.lock.unlock()
}

func recordSysStats(samples: [Float]) {
    let peak = samples.reduce(0 as Float) { max($0, abs($1)) }
    stats.lock.lock()
    stats.sysFrames += samples.count
    if peak > stats.sysPeak { stats.sysPeak = peak }
    stats.lock.unlock()
}

// MARK: - Capture timing (diagnostics)
//
// Where each stream's first frame fell on the host clock, and whether the
// frames after it kept pace — see StreamTiming.swift. Reported once, as
// `capture_timing`, just before `stopped`.

/// The host clock in seconds: `mach_absolute_time`'s timebase, which an input
/// tap's `AVAudioTime.hostTime` and ScreenCaptureKit's presentation timestamps
/// are both expected to be in. Each interval reports its first frame's arrival
/// beside its stamp, which is what checks that expectation per stream.
func hostSecondsNow() -> Double {
    AVAudioTime.seconds(forHostTime: mach_absolute_time())
}

/// Frame 0 of both WAVs, and what every host time `capture_timing` reports is
/// relative to. Taken here, before either stream starts: main.swift
/// initialises its globals in order, so this runs ahead of `engine.start()`
/// below.
let timingEpoch = hostSecondsNow()

let micTiming = StreamTiming()
let sysTiming = StreamTiming()

let pauseClock = PauseClock()
let micPlacer = StreamPlacer(epoch: timingEpoch, pauses: pauseClock)
let sysPlacer = StreamPlacer(epoch: timingEpoch, pauses: pauseClock)

/// One stream's converted audio on its way to the writers: placed by stamp,
/// written to the full recording and then to the chunks, and noted in
/// `capture_timing`. What the full recording turns away goes no further.
struct PlacedStream {
    let placer: StreamPlacer
    let timing: StreamTiming
    let full: FullRecordingWriter
    let chunks: (_ samples: [Float], _ buffer: AVAudioPCMBuffer) -> Void

    /// False when nothing was written: the input was stamped inside a pause,
    /// or the full recording turned it away. Empty `samples` still count, as
    /// frames the converter holds.
    @discardableResult
    func write(_ samples: [Float], stamp: Double?, arrival: Double, inFrames: Int, inRate: Double) -> Bool {
        guard let p = placer.place(frames: samples.count, stamp: stamp, arrival: arrival, inFrames: inFrames, inRate: inRate),
              write(samples, at: p) else { return false }
        let kept = samples.count - min(p.skip, samples.count)
        timing.note(stamp: stamp, arrival: arrival, inFrames: inFrames, inRate: inRate, outFrames: kept, at: p.frame)
        return true
    }

    /// Writes what `conv` still holds now that its input has ended.
    func writeTail(of conv: AVAudioConverter) {
        let tail = flushConverter(conv)
        guard !tail.isEmpty else { return }
        let p = placer.placeTail(frames: tail.count)
        if write(tail, at: p) { timing.noteTail(frames: tail.count, at: p.frame) }
    }

    private func write(_ samples: [Float], at p: Placement) -> Bool {
        var silence = p.silence
        while silence > 0 {
            let n = min(silence, Int(targetSampleRate))
            guard pass([Float](repeating: 0, count: n)) else { return false }
            silence -= n
        }
        return pass(p.skip > 0 ? Array(samples.dropFirst(p.skip)) : samples)
    }

    private func pass(_ samples: [Float]) -> Bool {
        guard let buf = makeBuffer(samples) else { return true }
        guard full.write(buf) else { return false }
        chunks(samples, buf)
        return true
    }
}

let micStream = PlacedStream(placer: micPlacer, timing: micTiming, full: micFullWriter, chunks: micChunks)
let sysStream = PlacedStream(placer: sysPlacer, timing: sysTiming, full: sysFullWriter, chunks: sysChunks)

/// The mic's chunks are the live canceller's output when it runs.
func micChunks(_ samples: [Float], _ buf: AVAudioPCMBuffer) {
    if let echo = liveEcho { echo.pushMic(samples) } else { micWriter.write(buf) }
}

func sysChunks(_ samples: [Float], _ buf: AVAudioPCMBuffer) {
    sysWriter.write(buf)
    liveEcho?.pushSys(samples)
}

/// What a converter still holds when its input ends.
func flushConverter(_ conv: AVAudioConverter) -> [Float] {
    var tail: [Float] = []
    for _ in 0..<8 {
        guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: 4096) else { break }
        var error: NSError?
        let status = conv.convert(to: out, error: &error) { _, s in
            s.pointee = .endOfStream
            return nil
        }
        if status == .error { break }
        if out.frameLength > 0, let chans = out.floatChannelData {
            tail += UnsafeBufferPointer(start: chans[0], count: Int(out.frameLength))
        }
        if status == .endOfStream || out.frameLength == 0 { break }
    }
    return tail
}

// MARK: - Live echo cancellation (#257)

/// Off for an import, without a system stream, or with `--no-live-echo`; the
/// mic chunks are then the raw mic, as is everything if it can't be built.
let liveEcho: LiveEcho? = {
    let sysSource = args.firstIndex(of: "--sys-source").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
    if isImport || sysSource == "none" || args.contains("--no-live-echo") { return nil }
    // Both streams are placed on one epoch, so the echo trails sys by the
    // output and acoustic path alone; 0 is the lower bound the canceller
    // expects as a seed.
    let echo = LiveEcho(
        sampleRate: targetSampleRate,
        seedLagMs: 0,
        write: { samples in
            if let buf = makeBuffer(samples) { micWriter.write(buf) }
        }
    )
    if echo == nil {
        FileHandle.standardError.write(Data("live echo: unavailable, chunking the raw mic\n".utf8))
    }
    return echo
}()

// MARK: - Input device name (#174)
//
// The no-audio warning used to say "check your microphone", which named the one
// thing the user can't see. The failure that motivated this was a pair of
// headphones connected in *another room* holding the macOS default input: the
// frame counters climbed (the tap delivers samples whether or not anyone is
// audible), so only `chunks` staying at 0 revealed the fault, and that reads as
// "nobody has spoken yet" rather than as a broken device.
//
// WHICH DEVICE WE NAME: the one the tap is actually on, falling back to the
// system default. The two agree in the normal case and diverge exactly when
// something has gone wrong — and in that case the engine's device is both the
// truthful answer and the more useful one. If the engine ever fails to follow a
// default-input change (the fault `reconfigureMicAfterDeviceChange` below
// exists to repair), naming the system default would name a device that is
// already correct, and the warning would read as "your working mic is broken"
// while Humla quietly recorded a dead one.
//
// PRIVACY: device names are user-authored and routinely contain a real person's
// name ("Michael's AirPods Pro"). This value rides the heartbeat to a transient
// warning and stops there — it must never reach a diagnostics dump, a log that
// gets shared, or anything synced.

/// Human-readable name of a CoreAudio device, or nil if the HAL won't name it.
func audioDeviceName(_ id: AudioDeviceID) -> String? {
    guard id != AudioDeviceID(kAudioObjectUnknown) else { return nil }
    var address = propertyAddress(kAudioObjectPropertyName)
    var name: CFString? = nil
    var size = UInt32(MemoryLayout<CFString?>.size)
    let status = withUnsafeMutablePointer(to: &name) {
        AudioObjectGetPropertyData(id, &address, 0, nil, &size, $0)
    }
    guard status == noErr, let resolved = name as String? else { return nil }
    let trimmed = resolved.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
}

/// The device macOS currently considers the default input — what the engine
/// follows, and what the user sees selected in System Settings.
func defaultInputDeviceID() -> AudioDeviceID {
    defaultDeviceID(kAudioHardwarePropertyDefaultInputDevice)
}

/// The default output — where a call plays, and so where an echo on the mic
/// comes from. Read for the timing report only.
func defaultOutputDeviceID() -> AudioDeviceID {
    defaultDeviceID(kAudioHardwarePropertyDefaultOutputDevice)
}

func defaultDeviceID(_ selector: AudioObjectPropertySelector) -> AudioDeviceID {
    var address = propertyAddress(selector)
    var id = AudioDeviceID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    let status = AudioObjectGetPropertyData(
        AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id
    )
    return status == noErr ? id : AudioDeviceID(kAudioObjectUnknown)
}

/// Name of the device the mic tap is running against. Called on the main
/// thread at tap-install time only — see `InputDevice` below.
func resolveInputDeviceName() -> String? {
    audioDeviceName(engine.inputNode.auAudioUnit.deviceID)
        ?? audioDeviceName(defaultInputDeviceID())
}

/// Best answer available when there is *no* tap — mic permission denied, the
/// input format came back unusable, or a device change left the engine without
/// one. The engine has no device to report in those states, but the HAL still
/// names what macOS would use, and that is the device the user has to go and
/// change. Naming it is the whole point of #174, and the tap failing to install
/// is the closest sibling of the fault that motivated it.
///
/// Note this reads the system default WITHOUT touching `engine.inputNode` —
/// which is what makes it safe on the paths where the engine is broken.
func resolveDefaultInputDeviceName() -> String? {
    audioDeviceName(defaultInputDeviceID())
}

/// Cache for the resolved name. The heartbeat fires on its own queue, and
/// reaching into `AVAudioEngine` from there to re-resolve every 2s would both
/// touch the engine off the main thread and re-query the HAL for a value that
/// only changes when the tap is reinstalled. Resolved where that happens
/// instead (`installMicTap`, always on the main thread) and read here.
final class InputDevice {
    private let lock = NSLock()
    private var name: String?
    func set(_ value: String?) {
        lock.lock()
        name = value
        lock.unlock()
    }
    func get() -> String? {
        lock.lock()
        defer { lock.unlock() }
        return name
    }
}
let inputDevice = InputDevice()

/// The device the mic tap was last installed on, as an id — for the timing
/// report's latency figures, never for a name. Set where the tap is installed
/// (main thread), read at shutdown, for the same reason `InputDevice` is.
final class TappedInputDevice {
    private let lock = NSLock()
    private var id = AudioDeviceID(kAudioObjectUnknown)
    func set(_ value: AudioDeviceID) {
        lock.lock()
        id = value
        lock.unlock()
    }
    func get() -> AudioDeviceID {
        lock.lock()
        defer { lock.unlock() }
        return id
    }
}
let tappedInputDevice = TappedInputDevice()

func deviceUInt32(
    _ id: AudioObjectID,
    _ selector: AudioObjectPropertySelector,
    _ scope: AudioObjectPropertyScope
) -> UInt32? {
    var address = propertyAddress(selector, scope: scope)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    let status = AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value)
    return status == noErr ? value : nil
}

func deviceFloat64(
    _ id: AudioObjectID,
    _ selector: AudioObjectPropertySelector,
    _ scope: AudioObjectPropertyScope
) -> Double? {
    var address = propertyAddress(selector, scope: scope)
    var value: Float64 = 0
    var size = UInt32(MemoryLayout<Float64>.size)
    let status = AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value)
    return status == noErr && value.isFinite ? value : nil
}

/// Latency of a device's first stream in `scope`, which the HAL reports apart
/// from the device's own.
func firstStreamLatency(_ id: AudioObjectID, _ scope: AudioObjectPropertyScope) -> UInt32? {
    var address = propertyAddress(kAudioDevicePropertyStreams, scope: scope)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &address, 0, nil, &size) == noErr,
          size >= UInt32(MemoryLayout<AudioStreamID>.size) else { return nil }
    var streams = [AudioStreamID](
        repeating: 0,
        count: Int(size) / MemoryLayout<AudioStreamID>.size
    )
    guard AudioObjectGetPropertyData(id, &address, 0, nil, &size, &streams) == noErr,
          let first = streams.first else { return nil }
    return deviceUInt32(first, kAudioStreamPropertyLatency, kAudioObjectPropertyScopeGlobal)
}

/// One device's latency and clocking as the HAL reports it — what splits an
/// echo delay into the capture's start offset and the device's own path (a
/// built-in speaker's few milliseconds against a Bluetooth output's hundreds).
/// `clock_domain` says whether two devices share a sample clock, and so
/// whether their streams can drift apart at all.
///
/// The transport is its four-char code (`bltn`, `blue`, `usb `…), never the
/// device's name: names are display-only (#174) and this is persisted.
func deviceTimingReport(_ id: AudioDeviceID, scope: AudioObjectPropertyScope) -> [String: Any]? {
    guard id != AudioDeviceID(kAudioObjectUnknown) else { return nil }
    let global = kAudioObjectPropertyScopeGlobal
    var out: [String: Any] = [:]
    if let v = deviceUInt32(id, kAudioDevicePropertyTransportType, global) {
        out["transport"] = fourCCString(v)
    }
    if let v = deviceFloat64(id, kAudioDevicePropertyNominalSampleRate, global) {
        out["nominal_rate"] = v
    }
    if let v = deviceUInt32(id, kAudioDevicePropertyLatency, scope) {
        out["latency_frames"] = Int(v)
    }
    if let v = deviceUInt32(id, kAudioDevicePropertySafetyOffset, scope) {
        out["safety_offset_frames"] = Int(v)
    }
    if let v = deviceUInt32(id, kAudioDevicePropertyBufferFrameSize, scope) {
        out["buffer_frames"] = Int(v)
    }
    if let v = firstStreamLatency(id, scope) {
        out["stream_latency_frames"] = Int(v)
    }
    if let v = deviceUInt32(id, kAudioDevicePropertyClockDomain, global) {
        out["clock_domain"] = Int(v)
    }
    return out
}

/// Emit `capture_timing`. Called once, from shutdown: after the writers close,
/// so `frames_written` is final, and before `stopped`, after which the Rust
/// reader stops reading.
func emitCaptureTiming() {
    var devices: [String: Any] = [:]
    let tapped = tappedInputDevice.get()
    let inputID = tapped != AudioDeviceID(kAudioObjectUnknown) ? tapped : defaultInputDeviceID()
    if let d = deviceTimingReport(inputID, scope: kAudioObjectPropertyScopeInput) {
        devices["input"] = d
    }
    if let d = deviceTimingReport(defaultOutputDeviceID(), scope: kAudioObjectPropertyScopeOutput) {
        devices["output"] = d
    }
    let payload: [String: Any] = [
        "event": "capture_timing",
        // From 2 the WAVs are placed by stamp: a gap or overlap is not a step in them.
        "version": 2,
        "gap_threshold_ms": millis(deliveryGapThreshold),
        "streams": [
            micTiming.report(source: "mic", epoch: timingEpoch),
            sysTiming.report(source: "sys", epoch: timingEpoch),
        ],
        "devices": devices,
    ]
    // Checked rather than trusted: JSONSerialization raises on anything it
    // can't write, and that would take the `stopped` after this with it.
    guard JSONSerialization.isValidJSONObject(payload) else {
        FileHandle.standardError.write(Data("capture timing: payload not serialisable, skipped\n".utf8))
        return
    }
    emit(payload)
}

// Wrap a Float32 sample array into an AVAudioPCMBuffer for the writers. The
// writers expect mono Float32 at the target sample rate.
func makeBuffer(_ samples: [Float]) -> AVAudioPCMBuffer? {
    guard !samples.isEmpty,
          let buf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: AVAudioFrameCount(samples.count)) else {
        return nil
    }
    buf.frameLength = AVAudioFrameCount(samples.count)
    if let chans = buf.floatChannelData {
        samples.withUnsafeBufferPointer { src in
            chans[0].update(from: src.baseAddress!, count: samples.count)
        }
    }
    return buf
}

// MARK: - Downmix to mono

// AVAudioConverter fills a mono output only from a channel it can place as mono,
// centre or left, so an input whose channels carry no position (a multichannel
// USB interface, a discrete-layout file) converts to silence, even with
// `downmix` on. `firstChannel` reads input 1 instead: the channel a stereo
// input already gives.
func monoConverter(from inFormat: AVAudioFormat, firstChannel: Bool) -> AVAudioConverter? {
    guard let conv = AVAudioConverter(from: inFormat, to: targetFormat) else { return nil }
    if firstChannel { conv.channelMap = [0] }
    return conv
}

func hasPlacedMonoSource(_ format: AVAudioFormat) -> Bool {
    guard format.channelCount > 1 else { return true }
    guard let layout = format.channelLayout else { return false }
    let tag = layout.layoutTag
    switch tag {
    case kAudioChannelLayoutTag_UseChannelDescriptions:
        let acl = layout.layout
        let count = Int(acl.pointee.mNumberChannelDescriptions)
        guard count > 0,
              let offset = MemoryLayout<AudioChannelLayout>.offset(of: \AudioChannelLayout.mChannelDescriptions) else {
            return false
        }
        let first = UnsafeRawPointer(acl).advanced(by: offset)
            .assumingMemoryBound(to: AudioChannelDescription.self)
        let placed: Set<AudioChannelLabel> = [kAudioChannelLabel_Mono, kAudioChannelLabel_Center, kAudioChannelLabel_Left]
        return UnsafeBufferPointer(start: first, count: count).contains { placed.contains($0.mChannelLabel) }
    case kAudioChannelLayoutTag_UseChannelBitmap:
        let bitmap = layout.layout.pointee.mChannelBitmap
        return bitmap.contains(.bit_Left) || bitmap.contains(.bit_Center)
    default:
        let family = tag & 0xFFFF_0000
        return family != kAudioChannelLayoutTag_DiscreteInOrder && family != kAudioChannelLayoutTag_Unknown
    }
}

// MARK: - Mic via AVAudioEngine

let engine = AVAudioEngine()
var micConverter: AVAudioConverter?
/// Held across a tap callback's convert and write, and by the flush at stop,
/// which leaves `micConverter` nil so no callback converts after it.
let micLock = NSLock()

// Build the mic converter for `inFormat` and install the capture tap. Factored
// out so both initial setup and post-device-change recovery install an
// identical tap against whatever the current input format happens to be.
func installMicTap(_ input: AVAudioInputNode, format inFormat: AVAudioFormat) {
    // Input 1 whenever there are more than two channels, whatever the layout:
    // an interface's layout says nothing about which input the mic is on.
    micLock.lock()
    micConverter = monoConverter(from: inFormat, firstChannel: inFormat.channelCount > 2)
    micPlacer.converterReplaced()
    micLock.unlock()
    // Both callers are on the main thread (startup, and device-change
    // recovery). Cached rather than re-resolved per heartbeat — see `InputDevice`.
    inputDevice.set(resolveInputDeviceName())
    tappedInputDevice.set(engine.inputNode.auAudioUnit.deviceID)
    input.installTap(onBus: 0, bufferSize: 4096, format: inFormat) { buffer, when in
        let arrival = hostSecondsNow()
        micLock.lock()
        defer { micLock.unlock() }
        guard let conv = micConverter else { return }
        let ratio = targetSampleRate / inFormat.sampleRate
        let cap = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 1024)
        guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: cap) else { return }
        var error: NSError?
        var supplied = false
        let status = conv.convert(to: out, error: &error) { _, status in
            if supplied {
                status.pointee = .noDataNow
                return nil
            }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        guard status != .error else { return }
        var arr: [Float] = []
        if out.frameLength > 0, let chans = out.floatChannelData {
            arr = Array(UnsafeBufferPointer(start: chans[0], count: Int(out.frameLength)))
            recordMicStats(samples: arr)
        }
        let stamp = when.isHostTimeValid ? AVAudioTime.seconds(forHostTime: when.hostTime) : nil
        micStream.write(arr, stamp: stamp, arrival: arrival, inFrames: Int(buffer.frameLength), inRate: buffer.format.sampleRate)
    }
}

/// Writes what the mic converter still holds, and stops the tap converting.
func flushMicConverter() {
    micLock.lock()
    defer { micLock.unlock() }
    guard let conv = micConverter else { return }
    micConverter = nil
    micStream.writeTail(of: conv)
}

if !isImport {
do {
    let input = engine.inputNode
    // NOTE: do NOT call `input.setVoiceProcessingEnabled(true)`. It enables
    // hardware AEC, but the voice-processing IO unit takes over the audio
    // device for *both* directions, which ducks the system output (you
    // can't hear the other person on a call). The echo is cancelled in
    // software instead: live for the chunks (`LiveEcho`), and after stop for
    // the diarize (the echo pass).
    let inFormat = input.inputFormat(forBus: 0)
    if inFormat.sampleRate == 0 || inFormat.channelCount == 0 {
        emitError("mic_format_invalid", "Microphone input format invalid (sampleRate=\(inFormat.sampleRate), channels=\(inFormat.channelCount)). Dev binaries without an Info.plist may be silently denied audio. Try running 'pnpm tauri build --debug' and launching the .app instead of 'pnpm tauri dev'.")
        throw NSError(domain: "audio-capture", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid input format"])
    }
    installMicTap(input, format: inFormat)
    engine.prepare()
    try engine.start()
    holdSystemAwake()
} catch {
    // No tap was installed, so `installMicTap` never resolved a name — and this
    // is exactly the shape of failure #174 is about (mic permission silently
    // denied, no usable input device). The heartbeat keeps firing and the
    // no-audio warning latches at 10s, so it should be able to say which device
    // it isn't hearing here too.
    inputDevice.set(resolveDefaultInputDeviceName())
    emitError("mic_failed", "mic engine: \(error.localizedDescription)", detail: error.localizedDescription)
}
} // if !isImport

// MARK: - System audio via ScreenCaptureKit

final class StreamDelegate: NSObject, SCStreamDelegate {
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emitError("screen_capture_stopped", "screen capture stopped: \(error.localizedDescription)", detail: error.localizedDescription)
    }
    func outputVideoEffectDidStart(for stream: SCStream) {
        FileHandle.standardError.write(Data("scstream: video effect started\n".utf8))
    }
    func outputVideoEffectDidStop(for stream: SCStream) {
        FileHandle.standardError.write(Data("scstream: video effect stopped\n".utf8))
    }
}

let streamDelegate = StreamDelegate()

final class SystemAudioOutput: NSObject, SCStreamOutput {
    var converter: AVAudioConverter?
    var inFormat: AVAudioFormat?
    var bufferCount: Int = 0
    /// Held across a buffer's convert and write, and by `flush`, which ends the
    /// stream: ScreenCaptureKit delivers on its own queue until `stopCapture`.
    private let lock = NSLock()
    private var flushed = false

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio else { return }
        let arrival = hostSecondsNow()
        lock.lock()
        defer { lock.unlock() }
        guard !flushed else { return }
        bufferCount += 1
        if bufferCount == 1 {
            FileHandle.standardError.write(Data("scstream: first audio buffer received\n".utf8))
        }
        guard CMSampleBufferIsValid(sampleBuffer),
              let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc)?.pointee
        else {
            if bufferCount <= 3 {
                FileHandle.standardError.write(Data("scstream: invalid audio buffer (count=\(bufferCount))\n".utf8))
            }
            return
        }
        if bufferCount == 1 {
            FileHandle.standardError.write(Data(
                "scstream: input format sr=\(asbd.mSampleRate)Hz channels=\(asbd.mChannelsPerFrame) bytes/frame=\(asbd.mBytesPerFrame) flags=\(asbd.mFormatFlags)\n".utf8
            ))
        }

        // Build/refresh source format
        if inFormat == nil || inFormat?.sampleRate != asbd.mSampleRate ||
            inFormat?.channelCount != asbd.mChannelsPerFrame {
            var asbdCopy = asbd
            inFormat = AVAudioFormat(streamDescription: &asbdCopy)
            if let inF = inFormat {
                converter = AVAudioConverter(from: inF, to: targetFormat)
                sysPlacer.converterReplaced()
                FileHandle.standardError.write(Data(
                    "scstream: built converter inFormat=\(inF) → target\n".utf8
                ))
            } else {
                FileHandle.standardError.write(Data(
                    "scstream: AVAudioFormat(streamDescription:) returned nil\n".utf8
                ))
            }
        }
        guard let inFormat = inFormat, let conv = converter else {
            if bufferCount <= 3 {
                FileHandle.standardError.write(Data(
                    "scstream: bail at converter check (inFormat=\(self.inFormat as Any), conv=\(self.converter as Any))\n".utf8
                ))
            }
            return
        }

        // CMSampleBuffer → AVAudioPCMBuffer
        let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(sampleBuffer))
        guard frames > 0 else {
            if bufferCount <= 3 {
                FileHandle.standardError.write(Data("scstream: zero frames\n".utf8))
            }
            return
        }
        guard let inBuffer = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: frames) else {
            FileHandle.standardError.write(Data("scstream: AVAudioPCMBuffer alloc failed\n".utf8))
            return
        }
        inBuffer.frameLength = frames

        // SCK delivers deinterleaved Float32 with up to N channels (2 for
        // stereo system audio). The default `AudioBufferList()` only holds
        // ONE AudioBuffer slot; CMSampleBufferGetAudioBufferListWith… needs
        // a slot per channel and returns -12737
        // (kCMSampleBufferError_ArrayTooSmall) if the list is too small.
        // Allocate dynamically based on channel count.
        var blockBuffer: CMBlockBuffer?
        let numBuffers = max(1, Int(inFormat.channelCount))
        let listSize = MemoryLayout<AudioBufferList>.size
            + max(0, numBuffers - 1) * MemoryLayout<AudioBuffer>.size
        let abl = AudioBufferList.allocate(maximumBuffers: numBuffers)
        defer { free(abl.unsafeMutablePointer) }

        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer,
            bufferListSizeNeededOut: nil,
            bufferListOut: abl.unsafeMutablePointer,
            bufferListSize: listSize,
            blockBufferAllocator: nil,
            blockBufferMemoryAllocator: nil,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,
            blockBufferOut: &blockBuffer
        )
        guard status == noErr else {
            if bufferCount <= 3 {
                FileHandle.standardError.write(Data("scstream: GetAudioBufferList status=\(status) (numBuffers=\(numBuffers), listSize=\(listSize))\n".utf8))
            }
            return
        }

        // Copy each channel from the source list into the matching slot in
        // inBuffer's deinterleaved layout.
        let inAbl = UnsafeMutableAudioBufferListPointer(inBuffer.mutableAudioBufferList)
        let copyChannels = min(inAbl.count, abl.count)
        for i in 0..<copyChannels {
            if let dst = inAbl[i].mData, let src = abl[i].mData {
                let n = Int(min(abl[i].mDataByteSize, inAbl[i].mDataByteSize))
                memcpy(dst, src, n)
            }
        }

        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        convertAndWrite(inBuffer, converter: conv, stamp: pts.isNumeric ? pts.seconds : nil, arrival: arrival)
    }

    /// Tap path entry point (macOS 14.2+): the same conversion and writers as
    /// a ScreenCaptureKit buffer, for a buffer already copied out of the
    /// tap's IOProc. Rebuilds the converter whenever the tap's format changes
    /// (an output device switch, or AirPods dropping into call mode).
    func ingest(_ inBuffer: AVAudioPCMBuffer, stamp: Double?, arrival: Double) {
        lock.lock()
        defer { lock.unlock() }
        guard !flushed else { return }
        bufferCount += 1
        let f = inBuffer.format
        if inFormat == nil || inFormat?.sampleRate != f.sampleRate ||
            inFormat?.channelCount != f.channelCount ||
            inFormat?.isInterleaved != f.isInterleaved ||
            inFormat?.commonFormat != f.commonFormat {
            inFormat = f
            converter = AVAudioConverter(from: f, to: targetFormat)
            sysPlacer.converterReplaced()
            FileHandle.standardError.write(Data("tap: built converter inFormat=\(f) → target\n".utf8))
        }
        guard let conv = converter else { return }
        convertAndWrite(inBuffer, converter: conv, stamp: stamp, arrival: arrival)
    }

    private func convertAndWrite(_ inBuffer: AVAudioPCMBuffer, converter conv: AVAudioConverter, stamp: Double?, arrival: Double) {
        let frames = inBuffer.frameLength
        let inRate = inBuffer.format.sampleRate
        let ratio = targetSampleRate / inRate
        let cap = AVAudioFrameCount(Double(frames) * ratio + 1024)
        guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: cap) else {
            FileHandle.standardError.write(Data("sys: out PCMBuffer alloc failed\n".utf8))
            return
        }

        var error: NSError?
        var supplied = false
        let convStatus = conv.convert(to: out, error: &error) { _, status in
            if supplied { status.pointee = .noDataNow; return nil }
            supplied = true
            status.pointee = .haveData
            return inBuffer
        }
        if convStatus == .error {
            if bufferCount <= 3 {
                let msg = error?.localizedDescription ?? "unknown"
                FileHandle.standardError.write(Data("sys: conv.convert error: \(msg)\n".utf8))
            }
            return
        }
        guard let chans = out.floatChannelData else {
            if bufferCount <= 3 {
                FileHandle.standardError.write(Data("sys: no floatChannelData on out buffer\n".utf8))
            }
            return
        }
        let n = Int(out.frameLength)
        let arr = Array(UnsafeBufferPointer(start: chans[0], count: n))
        recordSysStats(samples: arr)
        // One dropped on an early return above is never noted, so
        // `capture_timing` shows it as a gap.
        guard sysStream.write(arr, stamp: stamp, arrival: arrival, inFrames: Int(frames), inRate: inRate) else { return }
        if bufferCount == 1 {
            FileHandle.standardError.write(Data("sys: first buffer written (n=\(n) samples)\n".utf8))
        }
    }

    /// Writes what the converter still holds and ends the stream: a buffer
    /// delivered after this is dropped.
    func flush() {
        lock.lock()
        defer { lock.unlock() }
        guard !flushed else { return }
        flushed = true
        if let conv = converter { sysStream.writeTail(of: conv) }
    }
}

let systemOutput = SystemAudioOutput()
var scStream: SCStream?
/// The process tap feeding the sys stream on macOS 14.2+. `Any` so the
/// global can exist on macOS 13, where the type is unavailable.
var systemTap: Any?

/// `--sys-source tap | sck | none`, chosen by the app from the permissions it
/// holds (`permissions::system_audio_source`). No flag means ScreenCaptureKit.
let systemAudioSource: String = {
    guard let i = args.firstIndex(of: "--sys-source"), i + 1 < args.count else { return "sck" }
    return args[i + 1]
}()

func startSystemAudio() async {
    if systemAudioSource == "none" { return }
    if #available(macOS 14.2, *), systemAudioSource == "tap" {
        let tap = SystemAudioTap(output: systemOutput)
        do {
            try tap.start()
            systemTap = tap
            holdSystemAwake()
            return
        } catch {
            // ScreenCaptureKit without its permission would prompt mid-meeting.
            guard screenStatusString() == "granted" else {
                emitError("system_audio_failed", "system audio: \(error)", detail: "\(error)")
                return
            }
            FileHandle.standardError.write(Data("tap: \(error); falling back to ScreenCaptureKit\n".utf8))
        }
    }
    await startScreenCaptureAudio()
}

func stopSystemTap() {
    if #available(macOS 14.2, *), let tap = systemTap as? SystemAudioTap {
        tap.stop()
    }
    systemTap = nil
}

func startScreenCaptureAudio() async {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            emitError("no_display", "no display")
            return
        }
        // Filter excludes our own process so we don't capture our own output.
        let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])

        let cfg = SCStreamConfiguration()
        cfg.capturesAudio = true
        cfg.excludesCurrentProcessAudio = true
        cfg.sampleRate = 48_000
        cfg.channelCount = 2
        // Minimize video work; we still need a video stream for SCK to be happy.
        cfg.width = 2
        cfg.height = 2
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        cfg.queueDepth = 5

        let stream = SCStream(filter: filter, configuration: cfg, delegate: streamDelegate)
        FileHandle.standardError.write(Data("scstream: starting capture (display=\(display.displayID))\n".utf8))
        let q = DispatchQueue(label: "sck.audio")
        try stream.addStreamOutput(systemOutput, type: .audio, sampleHandlerQueue: q)
        // Adding a video output is required by SCK; we just discard.
        try stream.addStreamOutput(NoopVideoOutput(), type: .screen, sampleHandlerQueue: DispatchQueue(label: "sck.video"))
        try await stream.startCapture()
        scStream = stream
        holdSystemAwake()
        FileHandle.standardError.write(Data("scstream: capture started successfully\n".utf8))
    } catch {
        emitError("screen_capture_failed", "screen capture: \(error.localizedDescription)", detail: error.localizedDescription)
    }
}

final class NoopVideoOutput: NSObject, SCStreamOutput {
    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {}
}

if !isImport {
    Task { await startSystemAudio() }
}

// MARK: - Heartbeat (every 2s) for live diagnostics

let hbQueue = DispatchQueue(label: "heartbeat")
let hbTimer = DispatchSource.makeTimerSource(queue: hbQueue)
hbTimer.schedule(deadline: .now() + 2, repeating: 2)
hbTimer.setEventHandler {
    stats.lock.lock()
    let mF = stats.micFrames
    let sF = stats.sysFrames
    let ch = stats.chunks
    let mp = stats.micPeak
    let sp = stats.sysPeak
    stats.micPeak = 0
    stats.sysPeak = 0
    stats.lock.unlock()
    var payload: [String: Any] = [
        "event": "heartbeat",
        "mic_frames": mF,
        "sys_frames": sF,
        "chunks": ch,
        "mic_peak": mp,
        "sys_peak": sp,
    ]
    // Omitted rather than sent as null when the HAL won't name the device; the
    // Rust side defaults the field and the warning falls back to its
    // device-less copy.
    if let device = inputDevice.get() { payload["input_device"] = device }
    emit(payload)
}
if !isImport {
    hbTimer.resume()
}

// MARK: - Pause / Resume via SIGUSR1 / SIGUSR2

var paused: Bool = false

func pauseCapture() {
    if paused { return }
    paused = true
    pauseClock.pause(at: hostSecondsNow())
    engine.pause()
    stopSystemTap()
    if let s = scStream {
        Task { try? await s.stopCapture() }
        scStream = nil
    }
    emit(["event": "paused"])
}

func resumeCapture() {
    if !paused { return }
    paused = false
    // Marked at resume rather than at pause: a ScreenCaptureKit stream stops
    // asynchronously, and a straggler delivered after the pause still belongs
    // to the interval before it.
    micTiming.openInterval("resume")
    sysTiming.openInterval("resume")
    pauseClock.resume(at: hostSecondsNow())
    micPlacer.openInterval()
    sysPlacer.openInterval()
    do {
        try engine.start()
    } catch {
        emitError("mic_resume_failed", "resume mic: \(error.localizedDescription)", detail: error.localizedDescription)
    }
    Task { await startSystemAudio() }
    emit(["event": "resumed"])
}

let pauseSrc = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
let resumeSrc = DispatchSource.makeSignalSource(signal: SIGUSR2, queue: .main)
signal(SIGUSR1, SIG_IGN)
signal(SIGUSR2, SIG_IGN)
pauseSrc.setEventHandler { pauseCapture() }
resumeSrc.setEventHandler { resumeCapture() }
if !isImport {
    pauseSrc.resume()
    resumeSrc.resume()
    // Sleep pauses every recording. Rust pauses it, so the session's phase has
    // one owner; the notification center keeps the observer for the process's life.
    _ = NSWorkspace.shared.notificationCenter.addObserver(
        forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
    ) { _ in
        emit(["event": "sleep"])
    }
}

// MARK: - Audio device / configuration change recovery
//
// Re-establish mic capture after an audio device or format change mid-recording
// (e.g. plugging in HDMI, a USB interface, or AirPods). On a configuration
// change AVAudioEngine stops itself and the input format can change out from
// under the existing tap; without re-reading the format, re-tapping, and
// restarting, the mic tap silently stops firing for the rest of the session
// while ScreenCaptureKit (system audio) keeps running — the failure that
// produced a 3-minute mic stream alongside an 85-minute system stream. The
// notification's object is our engine; `.main` delivery serialises recovery
// with pause/resume/shutdown.
func reconfigureMicAfterDeviceChange() {
    let input = engine.inputNode
    input.removeTap(onBus: 0)
    let newFormat = input.inputFormat(forBus: 0)
    guard newFormat.sampleRate > 0, newFormat.channelCount > 0 else {
        // The tap is off and no new one goes on. Don't keep the old name — the
        // heartbeat would report a device capture has stopped using — but don't
        // clear it either: the system default is a *fresh* answer, and it names
        // the device the user actually has to go and change.
        inputDevice.set(resolveDefaultInputDeviceName())
        emitError("mic_not_resumed", "Audio device changed but the new microphone format is unavailable; mic capture did not resume.")
        return
    }
    micTiming.openInterval("device_change")
    installMicTap(input, format: newFormat)
    // While paused the engine is intentionally stopped — resumeCapture() starts
    // it later, now against the freshly-installed tap. Only restart here if we
    // were actively recording when the device changed.
    if !paused {
        do {
            engine.prepare()
            try engine.start()
        } catch {
            emitError("mic_restart_failed", "Failed to restart microphone after device change: \(error.localizedDescription)", detail: error.localizedDescription)
            return
        }
    }
    // The device rides its own field rather than being interpolated into
    // `message`: the Rust side logs `message` verbatim to stderr, and a device
    // name is display-only (it routinely contains a real person's name). The
    // toast text is composed there from the two parts.
    var payload: [String: Any] = [
        "event": "diagnostic",
        "message": "Audio input device changed; microphone capture resumed.",
    ]
    if let device = inputDevice.get() { payload["input_device"] = device }
    emit(payload)
}

if !isImport {
    NotificationCenter.default.addObserver(
        forName: .AVAudioEngineConfigurationChange,
        object: engine,
        queue: .main
    ) { _ in
        reconfigureMicAfterDeviceChange()
    }
}

// MARK: - Parent-death watchdog
//
// We `setsid()` from the Rust side so this sidecar gets its own session
// (necessary for TCC permissions to bind to the *sidecar's* binary identity
// rather than the parent's). A side effect of detached sessions is that the
// process survives parent death — the launching app crashing, a `pnpm tauri
// dev` reload, or a force-quit leaves an orphan running indefinitely. macOS
// will reparent it to launchd (PID 1) in those cases.
//
// Poll PPID every 2 s. If we see PID 1 as our parent, the launcher is gone
// and we should exit so the next launch starts cleanly without a zombie
// sidecar holding onto the mic.
let originalParentPid = getppid()
let parentWatchdog = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "parent.watchdog"))
parentWatchdog.schedule(deadline: .now() + 2, repeating: 2)
parentWatchdog.setEventHandler {
    if Launcher.gone(original: originalParentPid) {
        exit(0)
    }
}
if !isImport {
    parentWatchdog.resume()
}

// MARK: - Signal handling: SIGTERM / SIGINT → finalize

let sigSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
let sigSource2 = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)

let shutdown: () -> Void = {
    Task {
        // Close all writers FIRST, before any async cleanup that
        // might block. ScreenCaptureKit's `stopCapture()` has been
        // observed to take multiple seconds — if we await it before
        // closing the writers, the parent's SIGTERM grace window can
        // expire and SIGKILL truncates this process before any
        // `chunk` / `full_recording` / `stopped` events reach
        // stdout. That manifests on the user's side as "the last
        // 20–30 s of audio never gets transcribed" because the
        // chunks for that tail were ready to emit but never did.
        // engine.stop() is synchronous and returns immediately;
        // ChunkWriter.close() is also synchronous (queue.sync).
        engine.stop()
        // The tap stops synchronously, so it goes before the writers close.
        stopSystemTap()
        // The converters' tails, before the canceller takes its last input.
        flushMicConverter()
        systemOutput.flush()
        // Flushes the cleaned mic into its chunk writer, which closes below.
        // stderr, as the parent logs it.
        if let echo = liveEcho {
            FileHandle.standardError.write(Data("live echo: \(echo.finish())\n".utf8))
        }
        micFullWriter.close()
        sysFullWriter.close()
        micWriter.close()
        sysWriter.close()
        releaseSystemAwake()
        emitCaptureTiming()
        emit(["event": "stopped"])
        // Now best-effort SCK shutdown for cleanliness. If it stalls,
        // we've already emitted everything the parent needs and the
        // OS will reclaim resources on exit.
        if let s = scStream {
            try? await s.stopCapture()
        }
        // Final only once capture has stopped. stderr, because the parent
        // stops reading stdout at `stopped`.
        let late = (mic: micFullWriter.lateWriteCount(), sys: sysFullWriter.lateWriteCount())
        if late.mic + late.sys > 0 {
            FileHandle.standardError.write(Data(
                "capture timing: \(late.mic) mic / \(late.sys) sys buffer(s) reached a full-recording writer after it closed; dropped\n".utf8
            ))
        }
        exit(0)
    }
}

sigSource.setEventHandler(handler: shutdown)
sigSource2.setEventHandler(handler: shutdown)
if !isImport {
    sigSource.resume()
    sigSource2.resume()
}

// MARK: - Import replay
//
// Decode the source file to PCM, resample each block to the target 16 kHz
// mono format via AVAudioConverter, and feed the SAME mic writers as live
// capture. Runs at full speed (no realtime pacing) — the OS/disk buffers the
// per-chunk WAVs and the Rust reader applies a bounded-backlog semaphore so a
// fast replay can't swamp the transcribe queue. On completion it closes the
// writers (emitting the final chunk + `full_recording`), emits `stopped`, and
// exits. Only the mic writers are touched, so the Rust side sees a mic-only
// session and runs the mic-only diarize branch — exactly what we want.
func runImport(_ path: String) {
    let url = URL(fileURLWithPath: path)
    let file: AVAudioFile
    do {
        file = try AVAudioFile(forReading: url)
    } catch {
        emitError("import_open_failed", "import open \(url.lastPathComponent): \(error.localizedDescription)", detail: error.localizedDescription, file: url.lastPathComponent)
        emit(["event": "stopped"])
        exit(1)
    }

    let inFormat = file.processingFormat
    // A surround file keeps its centre channel, where the dialogue is.
    guard let converter = monoConverter(from: inFormat, firstChannel: !hasPlacedMonoSource(inFormat)) else {
        emitError("import_format_unsupported", "import: could not build converter from \(inFormat)", detail: "\(inFormat)")
        emit(["event": "stopped"])
        exit(1)
    }

    // Read/convert in ~1 s blocks. Block size is at the source rate; the
    // converter downmixes to mono and resamples to 16 kHz in one pass.
    let blockFrames = AVAudioFrameCount(max(inFormat.sampleRate, 16_000))
    // Track whether we've read any audio yet. AVAudioFile.read(into:) is known
    // to throw `_GenericObjCError error 0` at/near the end of some compressed
    // files (m4a/mp4/aac) instead of cleanly returning frameLength == 0. Once
    // we've already read at least one block, treat that throw as end-of-stream
    // rather than surfacing a scary error toast for an import that succeeded.
    var readAnyFrames = false
    while true {
        guard let inBuf = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: blockFrames) else { break }
        do {
            try file.read(into: inBuf)
        } catch {
            // Distinguish the benign AVAudioFile tail quirk from genuine
            // mid-file decode corruption by read position. `read(into:)` is
            // known to throw at/near the end of some compressed files instead
            // of cleanly returning frameLength == 0 — that throw lands within
            // ~one block of file.length. A throw well *before* the end means
            // the file failed to decode mid-stream, so treating it as clean
            // EOF would silently import a truncated file (exit 0, "stopped",
            // no error) while the user believes the whole file came in.
            // Surface those as a real error; keep the tail quirk silent.
            let atTail = file.framePosition >= file.length - Int64(blockFrames)
            if readAnyFrames && atTail { break } // tail-read quirk → EOF
            emitError("import_read_failed", "import read: \(error.localizedDescription)", detail: error.localizedDescription)
            break
        }
        if inBuf.frameLength == 0 { break } // EOF
        readAnyFrames = true

        let ratio = targetSampleRate / inFormat.sampleRate
        let cap = AVAudioFrameCount(Double(inBuf.frameLength) * ratio + 1024)
        guard let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: cap) else { break }
        var convErr: NSError?
        var supplied = false
        let status = converter.convert(to: out, error: &convErr) { _, s in
            if supplied { s.pointee = .noDataNow; return nil }
            supplied = true
            s.pointee = .haveData
            return inBuf
        }
        if status == .error {
            emitError("import_convert_failed", "import convert: \(convErr?.localizedDescription ?? "unknown")", detail: convErr?.localizedDescription)
            break
        }
        if out.frameLength > 0, let chans = out.floatChannelData {
            let n = Int(out.frameLength)
            let arr = Array(UnsafeBufferPointer(start: chans[0], count: n))
            if let buf = makeBuffer(arr) {
                micWriter.write(buf)
                micFullWriter.write(buf)
            }
        }
    }

    micWriter.close()
    micFullWriter.close()
    emit(["event": "stopped"])
    exit(0)
}

if let importPath = importPath {
    runImport(importPath)
} else {
    RunLoop.main.run()
}
