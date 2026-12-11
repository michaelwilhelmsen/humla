import Foundation

/// The on-device Parakeet TDT models the sidecar serves, by their `--model` spelling.
public enum AsrModelId: String, CaseIterable, Sendable {
    case pianissimoNo = "pianissimo-no"
    case parakeetV3 = "parakeet-v3"

    public var spec: AsrModelSpec {
        switch self {
        case .pianissimoNo:
            return AsrModelSpec(
                repo: "KlangAI/pianissimo-no-coreml",
                revision: "d93fe7c49d87ab03355507324a58118990a025a3",
                folderName: "pianissimo-no-coreml",
                bundles: [
                    "Preprocessor.mlmodelc", "Decoder.mlmodelc", "JointDecisionv3.mlmodelc",
                    "Prompt.mlmodelc", "Encoder.mlmodelc",
                ],
                files: ["parakeet_vocab.json", "parakeet_v3_vocab.json"],
                approximateBytes: [
                    "Preprocessor.mlmodelc": 630_000,
                    "Decoder.mlmodelc": 23_600_000,
                    "JointDecisionv3.mlmodelc": 12_300_000,
                    "Prompt.mlmodelc": 8_900_000,
                    "Encoder.mlmodelc": 602_000_000,
                    "parakeet_vocab.json": 151_000,
                    "parakeet_v3_vocab.json": 151_000,
                ]
            )
        case .parakeetV3:
            // FluidAudio's own build; `AsrModels.download` fetches it at the revision FluidAudio names.
            return AsrModelSpec(
                repo: "FluidInference/parakeet-tdt-0.6b-v3-coreml",
                revision: nil,
                folderName: "parakeet-tdt-0.6b-v3",
                bundles: [
                    "Preprocessor.mlmodelc", "Decoder.mlmodelc", "JointDecisionv3.mlmodelc",
                    "Encoder.mlmodelc",
                ],
                files: ["parakeet_vocab.json"],
                approximateBytes: [:]
            )
        }
    }

    public func directory(in modelsRoot: URL) -> URL {
        modelsRoot.appendingPathComponent(spec.folderName, isDirectory: true)
    }

    /// The row of the model's prompt table that selects the written language.
    /// Pianissimo's card gives 103 for Bokmål and 104 for Nynorsk; Bokmål is
    /// also what its encoder produces without the prompt step.
    public func promptIndex(language: String?) -> Int32? {
        switch self {
        case .parakeetV3:
            return nil
        case .pianissimoNo:
            return baseLanguage(language) == "nn" ? 104 : 103
        }
    }
}

func baseLanguage(_ code: String?) -> String {
    guard let code else { return "" }
    let base = code.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? ""
    return base.lowercased()
}

public struct AsrModelSpec: Sendable {
    public let repo: String
    /// A commit, or nil where FluidAudio pins the revision itself.
    public let revision: String?
    public let folderName: String
    /// Compiled CoreML bundles, directories at the top of the repo.
    public let bundles: [String]
    /// Plain files at the top of the repo.
    public let files: [String]
    let approximateBytes: [String: Int64]

    /// What has to exist for the model to load without fetching anything.
    public var requiredPaths: [String] {
        bundles.map { "\($0)/coremldata.bin" } + files
    }

    public func filesPresent(_ exists: (String) -> Bool) -> Bool {
        requiredPaths.allSatisfy(exists)
    }

    /// Each bundle's and file's share of a whole download, for one progress bar.
    public var downloadWeights: [String: Double] {
        let items = bundles + files
        let sizes = items.map { Double(approximateBytes[$0] ?? 1) }
        let total = sizes.reduce(0, +)
        return Dictionary(uniqueKeysWithValues: zip(items, sizes.map { $0 / total }))
    }
}
