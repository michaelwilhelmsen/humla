import { describe, expect, it } from "vitest";
import type { ProviderConfig, TranscribeConfig } from "./ipc";
import {
  modelsInUse,
  onDeviceChoices,
  OTHER_LANGUAGES,
  recommendedTranscriber,
  transcriberRows,
  whisperQuality,
  withWhisperQuality,
  type RowsInput,
  type TranscriberModel,
} from "./transcribers";

function model(id: string, over: Partial<TranscriberModel> = {}): TranscriberModel {
  return {
    id,
    label: id,
    kind: "multilingual",
    languages: [],
    languageCount: 99,
    detectsLanguage: true,
    engine: "whisper",
    downloaded: true,
    ...over,
  };
}

const turbo = model("large-v3-turbo-q5", { label: "Large v3 Turbo" });
const nb = model("nb-whisper-large-q5", { kind: "language_specific", languages: ["no", "nn"], languageCount: 2, detectsLanguage: false });
const pianissimo = model("pianissimo-no", { kind: "language_specific", languages: ["no", "nn"], languageCount: 2, detectsLanguage: false, engine: "parakeet" });
const parakeet = model("parakeet-v3", { kind: "language_specific", languages: ["en", "sv", "de"], languageCount: 3, engine: "parakeet" });
const local = (id: string, preset = "quality"): ProviderConfig => ({ provider: "local", model_id: id, preset, use_gpu: true });
const openai: ProviderConfig = { provider: "openai", model: "gpt-4o-transcribe" };

describe("the recommended model for a newly added language", () => {
  it("is a downloaded model made for the language, Parakeet first", () => {
    expect(recommendedTranscriber("no", [turbo, nb, pianissimo], local(turbo.id))).toEqual(local("pianissimo-no"));
    expect(recommendedTranscriber("no", [turbo, nb, { ...pianissimo, downloaded: false }], local(turbo.id))).toEqual(local(nb.id));
  });

  it("is else a downloaded Parakeet model that takes it", () => {
    expect(recommendedTranscriber("sv", [turbo, parakeet], openai)).toEqual(local(parakeet.id));
  });

  it("is else the default when the default takes it", () => {
    expect(recommendedTranscriber("fr", [turbo, parakeet], openai)).toEqual(openai);
  });

  it("is else any downloaded model that takes it", () => {
    expect(recommendedTranscriber("fr", [turbo, pianissimo], local(pianissimo.id))).toEqual(local(turbo.id));
  });

  it("is else the default", () => {
    expect(recommendedTranscriber("fr", [pianissimo], local(pianissimo.id))).toEqual(local(pianissimo.id));
  });

  it("runs at the default's quality", () => {
    expect(recommendedTranscriber("no", [nb], local(turbo.id, "fast"))).toEqual(local(nb.id, "fast"));
  });
});

describe("the rows of Who transcribes", () => {
  const names: Record<string, string> = { no: "Norwegian", en: "English", sv: "Swedish", da: "Danish" };
  const base = (config: TranscribeConfig, over: Partial<RowsInput> = {}): RowsInput => ({
    config,
    models: [turbo, pianissimo, parakeet],
    downloading: {},
    pending: {},
    keys: {},
    customBaseUrl: "",
    localOnly: false,
    languageName: (c) => names[c] ?? c,
    customLabel: "Custom endpoint",
    ...over,
  });

  it("lists the overrides by language name, then the default", () => {
    const rows = transcriberRows(
      base({ default: local(turbo.id), per_language: { sv: openai, en: local(parakeet.id), no: local(pianissimo.id) } }),
    );
    expect(rows.map((r) => [r.key, r.label])).toEqual([
      ["en", "parakeet-v3"],
      ["no", "pianissimo-no"],
      ["sv", "gpt-4o-transcribe"],
      [OTHER_LANGUAGES, "Large v3 Turbo"],
    ]);
    expect(rows.map((r) => r.onDevice)).toEqual([true, true, false, true]);
  });

  it("shows a pending download's progress on the row, which keeps its model", () => {
    const [row] = transcriberRows(
      base(
        { default: openai, per_language: {} },
        { pending: { [OTHER_LANGUAGES]: { modelId: "medium-q5", failed: false } }, downloading: { "medium-q5": { received: 42, total: 100 } } },
      ),
    );
    expect(row.cfg).toEqual(openai);
    expect(row.status).toEqual({ kind: "downloading", modelId: "medium-q5", percent: 42 });
  });

  it("offers a retry for a failed download, the row's own model or a pending one", () => {
    const failedPending = transcriberRows(
      base({ default: openai, per_language: {} }, { pending: { [OTHER_LANGUAGES]: { modelId: "medium-q5", failed: true } } }),
    );
    expect(failedPending[0].status).toEqual({ kind: "failed", modelId: "medium-q5" });
    const missing = transcriberRows(
      base({ default: local(parakeet.id), per_language: {} }, { models: [{ ...parakeet, downloaded: false }] }),
    );
    expect(missing[0].status).toEqual({ kind: "failed", modelId: parakeet.id });
  });

  it("asks for a key a cloud row lacks, once the key has been read", () => {
    const cfg = { default: openai, per_language: { sv: { provider: "deepgram", model: "nova-3" } as ProviderConfig } };
    expect(transcriberRows(base(cfg)).map((r) => r.status)).toEqual([null, null]);
    expect(transcriberRows(base(cfg, { keys: { openai: true, deepgram: false } })).map((r) => r.status)).toEqual([
      { kind: "add_key", provider: "deepgram" },
      null,
    ]);
  });

  it("asks to set up a custom endpoint without a base URL or a model", () => {
    const custom = (model: string): TranscribeConfig => ({ default: { provider: "custom", model }, per_language: {} });
    expect(transcriberRows(base(custom("scribe-v2")))[0].status).toEqual({ kind: "set_up" });
    expect(transcriberRows(base(custom(""), { customBaseUrl: "http://localhost:8000/v1" }))[0].status).toEqual({ kind: "set_up" });
    expect(transcriberRows(base(custom("scribe-v2"), { customBaseUrl: "http://localhost:8000/v1" }))[0].status).toBeNull();
  });

  it("shows what a local-only policy holds each row to", () => {
    const [row] = transcriberRows(base({ default: openai, per_language: {} }, { localOnly: true }));
    expect(row.cfg.provider).toBe("local");
  });
});

describe("the Whisper quality", () => {
  const config: TranscribeConfig = {
    default: openai,
    per_language: { sv: local(turbo.id, "fast"), no: local(pianissimo.id, "quality"), en: local(turbo.id, "balanced") },
  };

  it("reads the default's, else the first Whisper override's", () => {
    expect(whisperQuality(config, [turbo, pianissimo])).toBe("balanced");
    expect(whisperQuality({ ...config, default: local(turbo.id, "fast") }, [turbo, pianissimo])).toBe("fast");
    expect(whisperQuality({ default: openai, per_language: {} }, [turbo])).toBeNull();
  });

  it("writes every Whisper config and leaves Parakeet and cloud ones alone", () => {
    const next = withWhisperQuality(config, [turbo, pianissimo], "quality");
    expect(next.default).toEqual(openai);
    expect(next.per_language.sv).toEqual(local(turbo.id, "quality"));
    expect(next.per_language.en).toEqual(local(turbo.id, "quality"));
    expect(next.per_language.no).toBe(config.per_language.no);
  });
});

describe("which models are in use", () => {
  it("counts every row's local model and the speaker engine", () => {
    const used = modelsInUse([local(turbo.id), openai, local(pianissimo.id)], "nemotron3");
    expect([...used].sort()).toEqual(["large-v3-turbo-q5", "nemotron3", "pianissimo-no"]);
  });
});

describe("a row's on-device choices", () => {
  const models = [turbo, { ...nb, downloaded: false }, pianissimo, parakeet];

  it("offers the models that take the row's language, downloaded first", () => {
    expect(onDeviceChoices("no", models, openai).map((m) => m.id)).toEqual([turbo.id, pianissimo.id, nb.id]);
    expect(onDeviceChoices("sv", models, openai).map((m) => m.id)).toEqual([turbo.id, parakeet.id]);
  });

  it("offers every model on the default's row, and keeps a row's own model", () => {
    expect(onDeviceChoices(OTHER_LANGUAGES, models, openai)).toHaveLength(4);
    expect(onDeviceChoices("fr", models, local(pianissimo.id)).map((m) => m.id)).toEqual([turbo.id, pianissimo.id]);
  });
});
