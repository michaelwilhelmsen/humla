// What Settings → Transcription shows for `transcribe_config`: one row per
// language override plus the default, the model each row offers, which local
// models are in use, and the recommended model for a newly added language.

import type { LocalModelStatus, ProviderConfig, TranscribeConfig } from "./ipc";
import { supportsLanguage } from "./modelLanguages";
import { enforceLocalOnly } from "./orgPolicy";
import { isTranscribeKeyProvider, type TranscribeKeyProvider } from "./providers";

export type TranscriberModel = Pick<
  LocalModelStatus,
  "id" | "label" | "kind" | "languages" | "languageCount" | "detectsLanguage" | "engine" | "downloaded"
>;

/** The `default` slot's row key; an override's is its language code. */
export const OTHER_LANGUAGES = "";

export const DEFAULT_WHISPER_PRESET = "quality";

/** A model picked in a row whose download hasn't finished, or failed. */
export type PendingChoice = { modelId: string; failed: boolean };

export type DownloadProgress = { received: number; total: number | null };

export type RowStatus =
  | { kind: "downloading"; modelId: string; percent: number | null }
  | { kind: "failed"; modelId: string }
  | { kind: "add_key"; provider: TranscribeKeyProvider }
  | { kind: "set_up" }
  | null;

export type TranscriberRow = {
  /** A language code, or `OTHER_LANGUAGES` for the default. */
  key: string;
  cfg: ProviderConfig;
  label: string;
  onDevice: boolean;
  status: RowStatus;
};

const DEEPGRAM_LABEL: Record<string, string> = { "nova-3": "Nova-3", "nova-2": "Nova-2" };

/** What a picker shows for `cfg`. Custom has no label of its own here. */
export function transcriberLabel(cfg: ProviderConfig, models: TranscriberModel[], customLabel: string): string {
  switch (cfg.provider) {
    case "local":
      return models.find((m) => m.id === cfg.model_id)?.label ?? cfg.model_id;
    case "deepgram":
      return DEEPGRAM_LABEL[cfg.model] ?? cfg.model;
    case "custom":
      return customLabel;
    default:
      return cfg.model;
  }
}

/** Whether `cfg` can transcribe `language`; a cloud provider takes any. */
export function configSupports(cfg: ProviderConfig, language: string, models: TranscriberModel[]): boolean {
  if (cfg.provider !== "local") return true;
  const model = models.find((m) => m.id === cfg.model_id);
  return !model || supportsLanguage(model, language);
}

function isWhisper(cfg: ProviderConfig, models: TranscriberModel[]): cfg is Extract<ProviderConfig, { provider: "local" }> {
  return cfg.provider === "local" && models.find((m) => m.id === cfg.model_id)?.engine !== "parakeet";
}

function overrides(config: TranscribeConfig): [string, ProviderConfig][] {
  return Object.entries(config.per_language).sort(([a], [b]) => a.localeCompare(b));
}

/** The quality the Whisper configs run at: the default's, else the first override's. */
export function whisperQuality(config: TranscribeConfig, models: TranscriberModel[]): string | null {
  const first = [config.default, ...overrides(config).map(([, c]) => c)].find((c) => isWhisper(c, models));
  return first && first.provider === "local" ? first.preset : null;
}

/** `config` with every local Whisper config set to `preset`. */
export function withWhisperQuality(config: TranscribeConfig, models: TranscriberModel[], preset: string): TranscribeConfig {
  const set = (c: ProviderConfig): ProviderConfig => (isWhisper(c, models) ? { ...c, preset } : c);
  return {
    default: set(config.default),
    per_language: Object.fromEntries(Object.entries(config.per_language).map(([l, c]) => [l, set(c)])),
  };
}

/** A local config for `modelId`, at the quality the others run at. */
export function localConfig(modelId: string, preset: string | null): ProviderConfig {
  return { provider: "local", model_id: modelId, preset: preset ?? DEFAULT_WHISPER_PRESET, use_gpu: true };
}

/**
 * What a newly added language transcribes with: a model made for it, else a
 * Parakeet model that takes it, else the default when that takes it, else any
 * model that does, else the default. Only downloaded models count.
 */
export function recommendedTranscriber(
  language: string,
  models: TranscriberModel[],
  def: ProviderConfig,
): ProviderConfig {
  const preset = def.provider === "local" ? def.preset : null;
  const supporting = models.filter((m) => m.downloaded && supportsLanguage(m, language));
  const dedicated = supporting
    .filter((m) => m.kind === "language_specific" && !m.detectsLanguage)
    .sort((a, b) => Number(b.engine === "parakeet") - Number(a.engine === "parakeet"));
  const pick =
    dedicated[0] ??
    supporting.find((m) => m.engine === "parakeet") ??
    (configSupports(def, language, models) ? null : supporting[0]);
  return pick ? localConfig(pick.id, preset) : def;
}

function percent(p: DownloadProgress): number | null {
  return p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
}

/** The status slot of a row showing `cfg`, with at most one state in it. */
function rowStatus(
  cfg: ProviderConfig,
  pending: PendingChoice | undefined,
  input: Pick<RowsInput, "models" | "downloading" | "keys" | "customBaseUrl">,
): RowStatus {
  if (pending) {
    const progress = input.downloading[pending.modelId];
    if (progress) return { kind: "downloading", modelId: pending.modelId, percent: percent(progress) };
    if (pending.failed) return { kind: "failed", modelId: pending.modelId };
  }
  if (cfg.provider === "local") {
    const progress = input.downloading[cfg.model_id];
    if (progress) return { kind: "downloading", modelId: cfg.model_id, percent: percent(progress) };
    const model = input.models.find((m) => m.id === cfg.model_id);
    if (model && !model.downloaded) return { kind: "failed", modelId: cfg.model_id };
    return null;
  }
  if (cfg.provider === "custom") {
    return input.customBaseUrl.trim() && cfg.model.trim() ? null : { kind: "set_up" };
  }
  if (isTranscribeKeyProvider(cfg.provider) && input.keys[cfg.provider] === false) {
    return { kind: "add_key", provider: cfg.provider };
  }
  return null;
}

export type RowsInput = {
  config: TranscribeConfig;
  models: TranscriberModel[];
  downloading: Record<string, DownloadProgress>;
  pending: Record<string, PendingChoice>;
  /** Whether each provider has a stored key; a provider not yet read is left out. */
  keys: Partial<Record<TranscribeKeyProvider, boolean>>;
  customBaseUrl: string;
  /** `local_only` is in force: each row shows what it is held to. */
  localOnly: boolean;
  languageName: (code: string) => string;
  customLabel: string;
};

/** The overrides sorted by language name, then the default. */
export function transcriberRows(input: RowsInput): TranscriberRow[] {
  const shown = (cfg: ProviderConfig) => (input.localOnly ? enforceLocalOnly(cfg, input.customBaseUrl) : cfg);
  const row = (key: string, stored: ProviderConfig): TranscriberRow => {
    const cfg = shown(stored);
    return {
      key,
      cfg,
      label: transcriberLabel(cfg, input.models, input.customLabel),
      onDevice: cfg.provider === "local",
      status: rowStatus(cfg, input.pending[key], input),
    };
  };
  const collator = new Intl.Collator();
  const languages = Object.keys(input.config.per_language).sort((a, b) =>
    collator.compare(input.languageName(a), input.languageName(b)),
  );
  return [
    ...languages.map((l) => row(l, input.config.per_language[l])),
    row(OTHER_LANGUAGES, input.config.default),
  ];
}

/** `config` with the row `key` transcribing with `cfg`. */
export function withRow(config: TranscribeConfig, key: string, cfg: ProviderConfig): TranscribeConfig {
  return key === OTHER_LANGUAGES
    ? { ...config, default: cfg }
    : { ...config, per_language: { ...config.per_language, [key]: cfg } };
}

/** The local models and speaker engine something uses, by id. */
export function modelsInUse(configs: ProviderConfig[], speakerEngine: string): Set<string> {
  const ids = new Set<string>([speakerEngine]);
  for (const c of configs) if (c.provider === "local") ids.add(c.model_id);
  return ids;
}

export type CloudChoice = { provider: "openai" | "deepgram" | "groq"; model: string };

/** A picker entry's value: `local:<id>`, `<provider>:<model>` or `custom`. */
export function choiceValue(cfg: ProviderConfig): string {
  switch (cfg.provider) {
    case "local":
      return `local:${cfg.model_id}`;
    case "custom":
      return "custom";
    default:
      return `${cfg.provider}:${cfg.model}`;
  }
}

/**
 * The local models a row's picker offers, downloaded ones first: those that
 * take the row's language (every model on the default's row), and the row's
 * own model whatever it takes.
 */
export function onDeviceChoices<M extends TranscriberModel>(key: string, models: M[], current: ProviderConfig): M[] {
  const currentId = current.provider === "local" ? current.model_id : null;
  const offered = models.filter(
    (m) => m.id === currentId || key === OTHER_LANGUAGES || supportsLanguage(m, key),
  );
  return [...offered.filter((m) => m.downloaded), ...offered.filter((m) => !m.downloaded)];
}
