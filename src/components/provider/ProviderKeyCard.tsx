import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { Btn } from "../../pages/settings/components/Btn";
import { useProviderKey } from "./useProviderKey";
import type { KeyOnlyProvider } from "../../lib/providers";

// A custom endpoint has a card of its own (`CustomEndpointCard`).
export type KeyProvider = KeyOnlyProvider;

// Default row copy per provider — consumers can override, but usually
// shouldn't have to. Labels are product names.
const DEFAULT_COPY: Record<
  KeyProvider,
  { label: string; description: MessageDescriptor; placeholder: string | MessageDescriptor }
> = {
  openai: {
    label: "OpenAI",
    description: msg`Cloud transcription (whisper-1, gpt-4o-transcribe) and cloud summaries.`,
    placeholder: "sk-…",
  },
  anthropic: {
    label: "Anthropic",
    description: msg`Claude summaries and chat.`,
    placeholder: "sk-ant-…",
  },
  deepgram: {
    label: "Deepgram",
    description: msg`Nova-3 and Nova-2 cloud transcription.`,
    placeholder: msg`Deepgram API key`,
  },
  groq: {
    label: "Groq",
    description: msg`Fast cloud Whisper (whisper-large-v3-turbo).`,
    placeholder: "gsk_…",
  },
};

// Settings-flavored key row over the shared useProviderKey mechanics.
export function ProviderKeyCard({
  provider,
  label = DEFAULT_COPY[provider].label,
  description,
  placeholder,
  compact = false,
}: {
  provider: KeyProvider;
  label?: string;
  description?: string;
  placeholder?: string;
  /** Inside a popover: no description, no row padding. */
  compact?: boolean;
}) {
  const { t, i18n } = useLingui();
  const key = useProviderKey(provider);
  const copy = DEFAULT_COPY[provider];
  const shownDescription = description ?? i18n._(copy.description);
  const shownPlaceholder =
    placeholder ?? (typeof copy.placeholder === "string" ? copy.placeholder : i18n._(copy.placeholder));

  return (
    <div className={compact ? "" : "py-3.5"}>
      <div className={compact ? "text-sm font-medium mb-2" : "text-sm"}>{label}</div>
      {!compact && (
        <p className="text-xs text-[var(--color-text-muted)] mt-0.5 mb-2">
          {shownDescription}
        </p>
      )}
      <div className="flex gap-2">
        <input
          type="password"
          value={key.draft}
          onChange={(e) => key.setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && key.save()}
          placeholder={key.hasKey ? t`•••••••• stored` : shownPlaceholder}
          autoFocus={compact}
          aria-label={t`${label} API key`}
          className="flex-1 min-w-0 text-sm px-3 py-2 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors"
        />
        <Btn onClick={key.save} disabled={!key.draft.trim()}>
          <Trans>Save</Trans>
        </Btn>
        <Btn onClick={key.test} disabled={!key.hasKey || key.testing}>
          {key.testing ? t`Testing…` : t`Test`}
        </Btn>
      </div>
      {key.result?.ok === true && (
        <p className="text-xs text-[var(--color-success)] mt-2">
          <Trans>Connected ✓</Trans>
        </p>

      )}
      {key.result?.ok === false && (
        <p className="text-xs text-[var(--color-danger)] mt-2 break-all">
          {key.result.message}
        </p>
      )}
    </div>
  );
}
