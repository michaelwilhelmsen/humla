import { vi } from "vitest";
import type { ComponentProps } from "react";
import type { LocalModelStatus, ProviderConfig } from "../lib/ipc";
import type { TranscriptionTab } from "../pages/settings/tabs/Transcription";
import { DEFAULTS, EMPTY_DIARIZE_STATE, EMPTY_LOCAL_STATE, type EditableKey } from "../pages/settings/types";

type Props = ComponentProps<typeof TranscriptionTab>;

/** Settings → Transcription's props with every handler a mock. */
export function transcriptionProps(
  def: ProviderConfig,
  {
    settings = {},
    perLanguage = {},
    ...rest
  }: Partial<Props> & {
    settings?: Partial<Record<EditableKey, string>>;
    perLanguage?: Record<string, ProviderConfig>;
  } = {},
): Props {
  return {
    s: { ...DEFAULTS, ...settings } as Record<EditableKey, string>,
    update: vi.fn(),
    transcribeConfig: { default: def, per_language: perLanguage },
    removeLanguageOverride: vi.fn(),
    chooseTranscriber: vi.fn(),
    addLanguage: vi.fn(),
    setWhisperQuality: vi.fn(),
    setCustomEndpoint: vi.fn(),
    pending: {},
    local: EMPTY_LOCAL_STATE,
    downloadModel: vi.fn(),
    cancelDownload: vi.fn(),
    deleteModel: vi.fn(),
    diarize: { nemotron3: EMPTY_DIARIZE_STATE, community1: EMPTY_DIARIZE_STATE },
    pendingEngine: null,
    chooseEngine: vi.fn(),
    downloadDiarize: vi.fn(),
    deleteDiarize: vi.fn(),
    ...rest,
  };
}

/** A local model as `local_models` lists it. */
export function localModel(
  id: string,
  label: string,
  languages: string[],
  { downloaded = true, engine = "whisper" }: { downloaded?: boolean; engine?: "whisper" | "parakeet" } = {},
): LocalModelStatus {
  return {
    id,
    label,
    sizeBytesHint: 500_000_000,
    kind: languages.length ? "language_specific" : "multilingual",
    languages,
    languageCount: languages.length || 99,
    detectsLanguage: languages.length !== 2,
    engine,
    downloaded,
    sizeBytes: downloaded ? 500_000_000 : null,
    path: downloaded ? "/x" : null,
  };
}
