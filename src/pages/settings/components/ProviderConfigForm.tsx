import { msg } from "@lingui/core/macro";
import type { I18n, MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type { ProviderConfig } from "../../../lib/ipc";
import {
  DEEPGRAM_MODELS,
  GROQ_MODELS,
  LOCAL_PROVIDER,
  PROVIDERS_BASE,
  TRANSCRIBE_MODELS,
  WHISPER_PRESETS,
  type Provider,
} from "../types";
import { optionLabel } from "../../../lib/locale";
import type { TranscribeProvider } from "../../../lib/providers";
import { Row } from "./Section";
import { Select } from "../../../components/ui/Select";
import { Toggle } from "./Toggle";
import { CustomModelField } from "../../../components/provider/CustomEndpoint";
import type { PolicyRule } from "../../../lib/orgPolicy";
import { ManagedRow } from "../ManagedRow";
import { ModelLanguages } from "../../../components/provider/ModelLanguages";
import { supportsLanguage, type LanguageScope } from "../../../lib/modelLanguages";

type LocalModelSummary = LanguageScope & {
  id: string;
  label: string;
  languageCount: number;
  detectsLanguage: boolean;
  engine: "whisper" | "parakeet";
  downloaded: boolean;
};

// Model-row description per provider; null shows none.
const MODEL_DESCRIPTIONS: Record<TranscribeProvider, MessageDescriptor | null> = {
  openai: null,
  deepgram: null,
  groq: null,
  local: msg`Downloaded models only.`,
  custom: msg`Enter exactly as the endpoint names it, e.g. elevenlabs/scribe-v2.`,
};

function described(i18n: I18n, d: MessageDescriptor | null): string {
  return d ? i18n._(d) : "";
}

// Reusable provider+model picker rendered as self-describing rows. Used by
// the Default provider section and the per-language override editor. Keeps
// the four provider variants' divergent fields (OpenAI: model, Local:
// model_id+preset+gpu, Deepgram: model, Groq: model) in one place so the
// two callers stay in lockstep.
//
// Returns a fragment of Rows so the parent Section's divide-y hairlines
// apply between them.
//
// `localModels` is the live list of downloaded local models (from
// `useSettings.local.models`). Used to:
//   1. Hide the Local option when nothing is downloaded.
//   2. Pre-select the first downloaded multilingual model when
//      switching to Local.
//   3. Filter the model_id picker to actually-downloaded files.
//
// `filterLocalToLanguage` (when set) restricts the local model picker to
// `LanguageSpecific` models matching the language PLUS multilingual
// fallbacks. Used by the per-language override form so "Norwegian → Local
// → ?" only offers NB Whisper or multilingual options.
export function ProviderConfigForm({
  value,
  onChange,
  localModels,
  filterLocalToLanguage,
  hideLocal = false,
  managed = null,
}: {
  value: ProviderConfig;
  onChange: (next: ProviderConfig) => void;
  localModels: LocalModelSummary[];
  filterLocalToLanguage?: string;
  hideLocal?: boolean;
  /** Who fixes the provider (`local_only`). `value` is then already the
   *  enforced config; the provider shows disabled. */
  managed?: PolicyRule | null;
}) {
  const { t, i18n } = useLingui();
  const provider = value.provider;
  const providerOptions = (withLocal: boolean) =>
    (withLocal ? [...PROVIDERS_BASE, LOCAL_PROVIDER] : PROVIDERS_BASE).map((o) => ({

      value: o.value,
      label: optionLabel(i18n, o.label),
    }));
  const localAvailable = !hideLocal && localModels.some((m) => m.downloaded);

  const localModelId = value.provider === "local" ? value.model_id : "";
  // The chosen model stays listed after the language changes under it.
  const localModelOptions = localModels
    .filter((m) => m.downloaded)
    .filter((m) => m.id === localModelId || !filterLocalToLanguage || supportsLanguage(m, filterLocalToLanguage))
    .map((m) => ({ value: m.id, label: m.label, meta: <ModelLanguages model={m} /> }));
  const modelSelect =
    value.provider === "openai" ? (
      <Select
        value={value.model}
        onChange={(v) => onChange({ provider: "openai", model: v })}
        options={TRANSCRIBE_MODELS.map((m) => ({ value: m, label: m }))}
      />
    ) : value.provider === "deepgram" ? (
      <Select
        value={value.model}
        onChange={(v) => onChange({ provider: "deepgram", model: v })}
        options={DEEPGRAM_MODELS.map((m) => ({ value: m, label: m }))}
      />
    ) : value.provider === "groq" ? (
      <Select
        value={value.model}
        onChange={(v) => onChange({ provider: "groq", model: v })}
        options={GROQ_MODELS.map((m) => ({ value: m, label: m }))}
      />
    ) : value.provider === "custom" ? null : (
      <Select
        value={value.model_id}
        onChange={(v) => onChange({ ...value, model_id: v })}
        options={
          localModelOptions.length > 0
            ? localModelOptions
            : [
                {
                  value: value.model_id,
                  label: t`${localModelId} (not downloaded)`,
                },
              ]
        }
      />
    );

  return (
    <>
      {managed ? (
        <ManagedRow
          label={t`Provider`}
          source={managed.source}
          reason={managed.reason}
          control={
            <Select
              value={provider}
              onChange={() => {}}
              options={providerOptions(true)}
              disabled
            />
          }
        />
      ) : (
        <Row
          label={t`Provider`}
          description={t`Where audio is transcribed — on this Mac or a cloud API.`}
          control={
            <Select
              value={provider}
              onChange={(v) => {
                const p = v as Provider;
                if (p === "openai") {
                  onChange({ provider: "openai", model: "whisper-1" });
                } else if (p === "local") {
                  const first = localModels.find(
                    (m) =>
                      m.downloaded &&
                      (filterLocalToLanguage
                        ? supportsLanguage(m, filterLocalToLanguage)
                        : m.kind === "multilingual"),
                  );
                  onChange({
                    provider: "local",
                    model_id: first?.id ?? "large-v3-turbo-q5",
                    preset: "quality",
                    use_gpu: true,
                  });
                } else if (p === "deepgram") {
                  onChange({ provider: "deepgram", model: "nova-3" });
                } else if (p === "groq") {
                  onChange({ provider: "groq", model: "whisper-large-v3-turbo" });
                } else if (p === "custom") {
                  onChange({ provider: "custom", model: "" });
                }
              }}
              options={providerOptions(localAvailable)}
            />
          }
        />
      )}

      {value.provider === "custom" ? (
        <CustomModelField
          value={value.model}
          onChange={(model) => onChange({ provider: "custom", model })}
          description={described(i18n, MODEL_DESCRIPTIONS.custom)}
        />
      ) : (
        <Row label={t`Model`} description={described(i18n, MODEL_DESCRIPTIONS[provider])} control={modelSelect} />
      )}

      {value.provider === "local" && localModels.find((m) => m.id === value.model_id)?.engine !== "parakeet" && (
        <>
          <Row
            label={t`Quality`}
            control={
              <Select
                value={value.preset}
                onChange={(v) => onChange({ ...value, preset: v })}
                options={WHISPER_PRESETS.map((o) => ({ value: o.value, label: i18n._(o.label) }))}

              />
            }
          />
          <Row
            label={t`Use Metal (Apple GPU)`}
            description={t`Optimize speed for Apple Silicon.`}
            control={
              <Toggle
                label={t`Use Metal (Apple GPU) for Whisper inference`}
                checked={value.use_gpu}
                onChange={(on) => onChange({ ...value, use_gpu: on })}
              />
            }
          />
        </>
      )}
    </>
  );
}
