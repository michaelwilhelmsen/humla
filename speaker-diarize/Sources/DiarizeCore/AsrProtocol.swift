import Foundation

/// One `asr-serve` request: `{"id":N,"wav":"/abs/path.wav","language":"no"}`.
public struct AsrRequest: Equatable, Sendable {
    public let id: Int
    public let wav: String
    public let language: String?

    public init(id: Int, wav: String, language: String?) {
        self.id = id
        self.wav = wav
        self.language = language
    }

    public struct Refusal: Error, Equatable {
        /// The request's id when the line carried one, so the answer can name it.
        public let id: Int?
        public let message: String
    }

    public static func parse(_ line: String) -> Result<AsrRequest, Refusal> {
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any]
        else {
            return .failure(Refusal(id: nil, message: "request is not a JSON object"))
        }
        guard let id = integer(object["id"]) else {
            return .failure(Refusal(id: nil, message: "request has no integer id"))
        }
        guard let wav = object["wav"] as? String, wav.hasPrefix("/") else {
            return .failure(Refusal(id: id, message: "request has no absolute wav path"))
        }
        let language = object["language"] as? String
        return .success(AsrRequest(id: id, wav: wav, language: language))
    }

    private static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
            return nil
        }
        let double = number.doubleValue
        guard double.rounded() == double, abs(double) < 1e15 else { return nil }
        return number.intValue
    }
}

public struct AsrToken: Equatable, Sendable {
    public let text: String
    public let start: Double
    public let end: Double

    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }
}

public struct AsrWord: Equatable, Sendable {
    public let text: String
    public let startMs: Int
    public let endMs: Int

    public init(text: String, startMs: Int, endMs: Int) {
        self.text = text
        self.startMs = startMs
        self.endMs = endMs
    }
}

/// Joins SentencePiece tokens into words: a token starting with `▁` or a space
/// opens a new word, any other continues the current one. Times are seconds in,
/// milliseconds out.
public func assembleWords(_ tokens: [AsrToken]) -> [AsrWord] {
    var words: [AsrWord] = []
    var text = ""
    var start = 0.0
    var end = 0.0

    func flush() {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        words.append(AsrWord(text: trimmed, startMs: milliseconds(start), endMs: milliseconds(end)))
    }

    for token in tokens {
        let piece = token.text
        if piece.isEmpty || piece == "<blank>" || piece == "<pad>" { continue }
        let marked = piece.hasPrefix("▁") || piece.hasPrefix(" ")
        let body = marked ? String(piece.dropFirst()) : piece
        if marked || text.isEmpty {
            flush()
            text = body
            start = token.start
        } else {
            text += body
        }
        end = token.end
    }
    flush()
    return words
}

func milliseconds(_ seconds: Double) -> Int {
    Int((seconds * 1000).rounded())
}

/// One `asr-serve` answer line.
public enum AsrAnswer: Equatable, Sendable {
    case transcript(id: Int, text: String, words: [AsrWord], ms: Int)
    case error(id: Int?, message: String)

    public func jsonLine() -> String {
        let object: [String: Any]
        switch self {
        case let .transcript(id, text, words, ms):
            object = [
                "id": id,
                "text": text,
                "words": words.map { ["text": $0.text, "start_ms": $0.startMs, "end_ms": $0.endMs] },
                "ms": ms,
            ]
        case let .error(id, message):
            object = [
                "id": id.map { $0 as Any } ?? NSNull(),
                "error": message.split(whereSeparator: \.isNewline).joined(separator: " "),
            ]
        }
        let data = (try? JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]
        )) ?? Data(#"{"id":null,"error":"answer could not be encoded"}"#.utf8)
        return String(decoding: data, as: UTF8.self)
    }
}

/// Whether the app that launched the sidecar, `original`, is gone: macOS hands
/// an orphan to launchd (PID 1).
public func launcherGone(original: Int32, current: Int32) -> Bool {
    current == 1 || (original != 1 && current != original)
}
