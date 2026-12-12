import { Cloud, Download, Laptop } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ProviderConfig } from "../../../lib/ipc";
import { Select, type SelectOption } from "../../../components/ui/Select";
import { FlagStack } from "../../../components/ui/Flag";
import {
  choiceValue,
  localConfig,
  onDeviceChoices,
  transcriberLabel,
  type TranscriberModel,
  type TranscriberRow,
} from "../../../lib/transcribers";
import { DEEPGRAM_MODELS, GROQ_MODELS, TRANSCRIBE_MODELS } from "../types";
import { formatBytes } from "./format";

const ICON = { size: 15, strokeWidth: 1.8, className: "shrink-0 text-[var(--color-text-muted)]", "aria-hidden": true };

type Model = TranscriberModel & { sizeBytesHint: number };

/** Which model transcribes a row: the models on this Mac that take its
 *  language, then the cloud ones unless a policy keeps audio on this Mac. */
export function TranscriberPicker({
  row,
  models,
  downloading,
  cloud,
  preset,
  customModel,
  ariaLabel,
  onChoose,
}: {
  row: TranscriberRow;
  models: Model[];
  downloading: Record<string, unknown>;
  cloud: boolean;
  /** The quality a newly picked Whisper model runs at. */
  preset: string | null;
  /** The model the custom endpoint is used with elsewhere. */
  customModel: string;
  ariaLabel: string;
  onChoose: (cfg: ProviderConfig) => void;
}) {
  const { t } = useLingui();
  const busy = Object.keys(downloading);
  const onDevice = { key: "local", label: <><Laptop size={13} strokeWidth={1.8} aria-hidden /><Trans>On this Mac</Trans></> };
  const inCloud = { key: "cloud", label: <><Cloud size={13} strokeWidth={1.8} aria-hidden /><Trans>Cloud</Trans></> };
  const muted = (text: string) => <span className="shrink-0 text-xs text-[var(--color-text-muted)]">{text}</span>;

  const local: SelectOption[] = onDeviceChoices(row.key, models, row.cfg).map((m) => ({
    value: `local:${m.id}`,
    label: m.label,
    group: onDevice,
    // One download at a time; the one running may still be picked.
    disabled: !m.downloaded && busy.length > 0 && !busy.includes(m.id),
    trailing: m.downloaded ? (
      <FlagStack model={m} />
    ) : (
      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--color-text-muted)]">
        <Download size={13} strokeWidth={1.8} aria-hidden />
        {formatBytes(m.sizeBytesHint)}
      </span>
    ),
  }));
  const cloudModels = (provider: "openai" | "deepgram" | "groq", ids: string[], name: string): SelectOption[] =>
    ids.map((model) => ({
      value: `${provider}:${model}`,
      label: transcriberLabel({ provider, model }, models, ""),
      group: inCloud,
      trailing: muted(name),
    }));
  const options = [
    ...local,
    ...(cloud
      ? [
          ...cloudModels("openai", TRANSCRIBE_MODELS, "OpenAI"),
          ...cloudModels("deepgram", DEEPGRAM_MODELS, "Deepgram"),
          ...cloudModels("groq", GROQ_MODELS, "Groq"),
          { value: "custom", label: t`Custom endpoint`, group: inCloud, trailing: muted(t`Your server`) },
        ]
      : []),
  ];

  function choose(value: string) {
    const [kind, ...rest] = value.split(":");
    const id = rest.join(":");
    if (kind === "local") {
      onChoose(localConfig(id, row.cfg.provider === "local" ? row.cfg.preset : preset));
    } else if (kind === "custom") {
      onChoose({ provider: "custom", model: customModel });
    } else if (kind === "openai" || kind === "deepgram" || kind === "groq") {
      onChoose({ provider: kind, model: id });
    }
  }

  return (
    <Select
      value={choiceValue(row.cfg)}
      onChange={choose}
      options={options}
      placeholder={row.label}
      ariaLabel={ariaLabel}
      className="w-[230px] max-w-full shrink-0 max-[920px]:order-last max-[920px]:w-full"
      contentClassName="max-w-[340px] min-w-[300px]"
      triggerIcon={row.onDevice ? <Laptop {...ICON} /> : <Cloud {...ICON} />}
    />
  );
}
