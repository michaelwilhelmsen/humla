import Foundation
import Testing
@testable import DiarizeCore

// MARK: - Model ids

@Test func modelIdsParseFromTheirCommandLineSpelling() {
    #expect(AsrModelId(rawValue: "pianissimo-no") == .pianissimoNo)
    #expect(AsrModelId(rawValue: "parakeet-v3") == .parakeetV3)
    #expect(AsrModelId(rawValue: "parakeet") == nil)
}

@Test func pianissimoIsPinnedToKlangsRevisionAndItsTopLevelFiles() {
    let spec = AsrModelId.pianissimoNo.spec
    #expect(spec.repo == "KlangAI/pianissimo-no-coreml")
    #expect(spec.revision == "d93fe7c49d87ab03355507324a58118990a025a3")
    #expect(spec.folderName == "pianissimo-no-coreml")
    #expect(Set(spec.bundles) == [
        "Preprocessor.mlmodelc", "Encoder.mlmodelc", "Decoder.mlmodelc",
        "JointDecisionv3.mlmodelc", "Prompt.mlmodelc",
    ])
    #expect(Set(spec.files) == ["parakeet_vocab.json", "parakeet_v3_vocab.json"])
    #expect(!spec.bundles.contains { $0.contains("/") }, "no subfolder, so no fp16 build")
}

@Test func parakeetV3LivesWhereFluidAudioKeepsItAndHasNoPrompt() {
    let spec = AsrModelId.parakeetV3.spec
    #expect(spec.repo == "FluidInference/parakeet-tdt-0.6b-v3-coreml")
    #expect(spec.revision == nil)
    #expect(spec.folderName == "parakeet-tdt-0.6b-v3")
    #expect(Set(spec.bundles) == [
        "Preprocessor.mlmodelc", "Encoder.mlmodelc", "Decoder.mlmodelc", "JointDecisionv3.mlmodelc",
    ])
    #expect(spec.files == ["parakeet_vocab.json"])
    #expect(!spec.bundles.contains("Prompt.mlmodelc"))
}

@Test func theModelDirectoryIsTheFolderUnderTheModelsRoot() {
    let root = URL(fileURLWithPath: "/tmp/models", isDirectory: true)
    #expect(AsrModelId.pianissimoNo.directory(in: root).path == "/tmp/models/pianissimo-no-coreml")
    #expect(AsrModelId.parakeetV3.directory(in: root).path == "/tmp/models/parakeet-tdt-0.6b-v3")
}

@Test func filesArePresentOnlyWhenEveryBundleIsCompiledAndEveryFileIsThere() {
    let spec = AsrModelId.parakeetV3.spec
    let all = Set(spec.requiredPaths)
    #expect(all.contains("Encoder.mlmodelc/coremldata.bin"))
    #expect(all.contains("parakeet_vocab.json"))
    #expect(spec.filesPresent { all.contains($0) })
    for missing in all {
        #expect(!spec.filesPresent { $0 != missing && all.contains($0) }, "\(missing) missing")
    }
}

@Test func largerBundlesWeighMoreInDownloadProgress() {
    let spec = AsrModelId.pianissimoNo.spec
    let weights = spec.downloadWeights
    #expect(abs(weights.values.reduce(0, +) - 1) < 1e-9)
    #expect(weights["Encoder.mlmodelc"]! > 0.9)
    #expect(Set(weights.keys) == Set(spec.bundles + spec.files))
}

// MARK: - Language prompt

@Test func pianissimoPicksNynorskOnlyForNn() {
    let id = AsrModelId.pianissimoNo
    #expect(id.promptIndex(language: "nn") == 104)
    #expect(id.promptIndex(language: "nn-NO") == 104)
    #expect(id.promptIndex(language: "NN") == 104)
    #expect(id.promptIndex(language: "no") == 103)
    #expect(id.promptIndex(language: "nb") == 103)
    #expect(id.promptIndex(language: "nb_NO") == 103)
}

@Test func pianissimoFallsBackToBokmalForAnythingElse() {
    let id = AsrModelId.pianissimoNo
    for language in [nil, "", "auto", "en", "sv"] as [String?] {
        #expect(id.promptIndex(language: language) == 103, "\(String(describing: language))")
    }
}

@Test func parakeetV3IgnoresLanguage() {
    for language in [nil, "nn", "no", "en"] as [String?] {
        #expect(AsrModelId.parakeetV3.promptIndex(language: language) == nil)
    }
}

// MARK: - Requests

@Test func aRequestLineParses() throws {
    let request = try AsrRequest.parse(#"{"id":7,"wav":"/tmp/a.wav","language":"nn"}"#).get()
    #expect(request == AsrRequest(id: 7, wav: "/tmp/a.wav", language: "nn"))
}

@Test func languageIsOptional() throws {
    #expect(try AsrRequest.parse(#"{"id":1,"wav":"/a.wav"}"#).get().language == nil)
    #expect(try AsrRequest.parse(#"{"id":1,"wav":"/a.wav","language":null}"#).get().language == nil)
}

@Test func aRelativeOrMissingWavIsRefusedWithTheRequestsId() {
    for line in [#"{"id":3,"wav":"a.wav"}"#, #"{"id":3}"#, #"{"id":3,"wav":""}"#, #"{"id":3,"wav":5}"#] {
        guard case .failure(let error) = AsrRequest.parse(line) else {
            Issue.record("accepted \(line)")
            continue
        }
        #expect(error.id == 3, "\(line)")
    }
}

@Test func aLineWithoutAnIntegerIdIsRefusedWithoutOne() {
    for line in ["", "not json", "[]", #"{"wav":"/a.wav"}"#, #"{"id":"3","wav":"/a.wav"}"#, #"{"id":1.5,"wav":"/a.wav"}"#] {
        guard case .failure(let error) = AsrRequest.parse(line) else {
            Issue.record("accepted \(line)")
            continue
        }
        #expect(error.id == nil, "\(line)")
    }
}

// MARK: - Words

@Test func tokensJoinIntoWordsAtBoundaryMarkers() {
    let words = assembleWords([
        AsrToken(text: "▁hel", start: 0.08, end: 0.16),
        AsrToken(text: "lo", start: 0.16, end: 0.32),
        AsrToken(text: " ver", start: 0.40, end: 0.48),
        AsrToken(text: "den", start: 0.48, end: 0.64),
        AsrToken(text: ".", start: 0.64, end: 0.72),
    ])
    #expect(words == [
        AsrWord(text: "hello", startMs: 80, endMs: 320),
        AsrWord(text: "verden.", startMs: 400, endMs: 720),
    ])
}

@Test func theFirstTokenStartsAWordEvenWithoutAMarker() {
    let words = assembleWords([AsrToken(text: "ja", start: 1.0, end: 1.2)])
    #expect(words == [AsrWord(text: "ja", startMs: 1000, endMs: 1200)])
}

@Test func specialAndEmptyTokensAreSkipped() {
    let words = assembleWords([
        AsrToken(text: "<blank>", start: 0, end: 0.1),
        AsrToken(text: "▁", start: 0.1, end: 0.2),
        AsrToken(text: "▁ok", start: 0.2, end: 0.3),
        AsrToken(text: "<pad>", start: 0.3, end: 0.4),
        AsrToken(text: "", start: 0.4, end: 0.5),
    ])
    #expect(words == [AsrWord(text: "ok", startMs: 200, endMs: 300)])
}

@Test func millisecondsAreRounded() {
    let words = assembleWords([AsrToken(text: "▁a", start: 0.0004, end: 0.0006)])
    #expect(words == [AsrWord(text: "a", startMs: 0, endMs: 1)])
}

// MARK: - Answers

func decoded(_ line: String) throws -> [String: Any] {
    #expect(!line.contains("\n"))
    return try #require(JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
}

@Test func aTranscriptAnswerCarriesTextWordsAndTime() throws {
    let line = AsrAnswer.transcript(
        id: 4, text: "hei på deg", words: [AsrWord(text: "hei", startMs: 0, endMs: 240)], ms: 37
    ).jsonLine()
    let object = try decoded(line)
    #expect(object["id"] as? Int == 4)
    #expect(object["text"] as? String == "hei på deg")
    #expect(object["ms"] as? Int == 37)
    let words = try #require(object["words"] as? [[String: Any]])
    #expect(words.count == 1)
    #expect(words[0]["text"] as? String == "hei")
    #expect(words[0]["start_ms"] as? Int == 0)
    #expect(words[0]["end_ms"] as? Int == 240)
    #expect(object["error"] == nil)
}

@Test func anErrorAnswerCarriesTheIdOrNull() throws {
    let object = try decoded(AsrAnswer.error(id: 9, message: "line one\nline two").jsonLine())
    #expect(object["id"] as? Int == 9)
    #expect(object["error"] as? String == "line one line two")
    #expect(object["text"] == nil)

    let unknown = try decoded(AsrAnswer.error(id: nil, message: "bad").jsonLine())
    #expect(unknown["id"] is NSNull)
}

@Test func pathsInAnswersAreNotEscaped() {
    #expect(AsrAnswer.error(id: 1, message: "no file /a/b.wav").jsonLine().contains("/a/b.wav"))
}

// MARK: - Launcher

@Test func theLauncherIsGoneWhenTheParentBecomesLaunchdOrChanges() {
    #expect(!launcherGone(original: 500, current: 500))
    #expect(launcherGone(original: 500, current: 1))
    #expect(launcherGone(original: 500, current: 600))
    #expect(launcherGone(original: 1, current: 1))
}
