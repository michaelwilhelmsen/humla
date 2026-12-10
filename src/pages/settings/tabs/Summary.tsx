import { useEffect, useState } from "react";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { Trans, useLingui } from "@lingui/react/macro";
import { Row, Section } from "../components/Section";
import { Select } from "../../../components/ui/Select";
import { Toggle } from "../components/Toggle";
import { OllamaConnect } from "../../../components/provider/OllamaConnect";
import { ProviderKeyCard } from "../../../components/provider/ProviderKeyCard";
import { CommandSnippet } from "../../../components/CommandSnippet";
import { RECOMMENDED_OLLAMA_MODEL, RECOMMENDED_OLLAMA_MODEL_16GB } from "../../../lib/localModels";
import { useCloudModels } from "../../../components/provider/useCloudModels";
import { useProviderKey } from "../../../components/provider/useProviderKey";
import { CopilotCard } from "../../../components/provider/CopilotCard";
import { CustomEndpointCard, CustomModelField } from "../../../components/provider/CustomEndpoint";
import { useCopilotStatus } from "../../../components/provider/useCopilot";
import { SUMMARY_PROVIDERS } from "../types";
import { ipc, type SummaryPrompt } from "../../../lib/ipc";
import { useWorkspaceScope, useLocalOnly } from "../../../lib/orgPolicy";
import { templateOptions, useActiveWorkspaceId, useOrgContentVersion, useOrgs } from "../../../lib/orgContent";
import { allowedUnderLocalOnly } from "../../../lib/providers";
import { ManagedRow } from "../ManagedRow";
import type { SettingsHook } from "../useSettings";

export function SummaryTab({
  s,
  update,
  onOpenTemplates,
}: Pick<SettingsHook, "s" | "update"> & { onOpenTemplates?: () => void }) {
  const { t, i18n } = useLingui();
  const providerOptions = SUMMARY_PROVIDERS.map((p) => ({ value: p.value, label: i18n._(p.label) }));
  const [templates, setTemplates] = useState<SummaryPrompt[]>([]);
  const activeWorkspaceId = useActiveWorkspaceId();
  const orgVersion = useOrgContentVersion();
  const orgs = useOrgs();
  useEffect(() => {
    let cancelled = false;
    ipc
      .summaryPromptsList()
      .then((next) => {
        if (!cancelled) setTemplates(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [orgVersion]);
  const { managed, known } = useLocalOnly();
  const workspaceScope = useWorkspaceScope();
  const provider = managed ? enforcedLlmProvider(s.summary_provider, s.custom_base_url, "local") : s.summary_provider;
  const isLocal = provider === "local";
  const isAnthropic = known && provider === "anthropic";
  // Called unconditionally (rules of hooks) and inert until that provider is
  // the chosen one — neither the Keychain slot nor the model listing is
  // touched otherwise.
  const isOpenAi = known && provider === "openai";
  const openaiKey = useProviderKey("openai", { enabled: isOpenAi });
  const openaiModels = useCloudModels("openai", openaiKey.hasKey, s.summary_model, {
    enabled: isOpenAi,
  });
  const anthropicKey = useProviderKey("anthropic", { enabled: isAnthropic });
  const anthropicModels = useCloudModels("anthropic", anthropicKey.hasKey, s.anthropic_model, {
    enabled: isAnthropic,
  });
  const isCopilot = known && provider === "copilot";
  const copilot = useCopilotStatus({ enabled: isCopilot });

  return (
    <>
      <Section title={t`Summaries`} scope={workspaceScope}>
        {managed ? (
          <ManagedRow
            label={t`Provider`}
            source={managed.source}
            reason={managed.reason}
            control={<Select value={provider} onChange={() => {}} options={providerOptions} disabled />}
          />
        ) : (
          <Row
            label={t`Provider`}
            description={t`Local keeps the transcript on your Mac. The others send it to the provider.`}
            control={
              <Select
                value={s.summary_provider}
                onChange={(v) => update("summary_provider", v)}
                options={providerOptions}
              />
            }
          />
        )}

        {isOpenAi && (
          <>
            <Row
              label={t`Model`}
              control={
                <Select
                  value={s.summary_model}
                  onChange={(v) => update("summary_model", v)}
                  options={openaiModels}
                />
              }
            />
            <ProviderKeyCard provider="openai" />
          </>
        )}

        {isAnthropic && (
          <>
            <Row
              label={t`Model`}
              control={
                <Select
                  value={s.anthropic_model}
                  onChange={(v) => update("anthropic_model", v)}
                  options={anthropicModels}
                />
              }
            />
            <ProviderKeyCard provider="anthropic" />
          </>
        )}

        {isCopilot && (
          <CopilotCard
            copilot={copilot}
            model={s.copilot_model}
            onModelChange={(v) => update("copilot_model", v)}
            modelDescription={t`Also used for titles.`}
          />
        )}

        {provider === "custom" && (
          <>
            <CustomEndpointCard
              baseUrl={s.custom_base_url}
              onBaseUrlChange={(v) => update("custom_base_url", v)}
              testModel={s.custom_model}
            />
            <CustomModelField
              value={s.custom_model}
              onChange={(v) => update("custom_model", v)}
              description={t`Also used for titles. The endpoint's own defaults apply.`}
            />
          </>
        )}

        {isLocal && (
          <>
            <OllamaConnect
              baseUrl={s.local_llm_base_url}
              onBaseUrlChange={(v) => update("local_llm_base_url", v)}
              model={s.local_llm_model}
              onModelChange={(v) => update("local_llm_model", v)}
            />
            <div className="py-3 space-y-2">
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>
                  Don't have a server?{" "}
                  <button
                    type="button"
                    onClick={() => openExternal("https://ollama.com/download")}
                    className="underline hover:text-[var(--color-text)]"
                  >
                    Install Ollama
                  </button>
                  , then pull the recommended model:
                </Trans>
              </p>
              <CommandSnippet
                command={`ollama pull ${RECOMMENDED_OLLAMA_MODEL}`}
                ariaLabel={t`Copy Ollama pull command`}
              />
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>
                  On a 16 GB Mac use <code>ollama pull {RECOMMENDED_OLLAMA_MODEL_16GB}</code> instead.{" "}
                  {RECOMMENDED_OLLAMA_MODEL} needs 24 GB.
                </Trans>
              </p>
            </div>
            <Row
              label={t`Thinking mode`}
              description={t`Qwen 3+ on Ollama. Can take many minutes on a long meeting.`}
              control={
                <Toggle
                  label={t`Enable thinking mode`}
                  checked={s.local_llm_think === "true"}
                  onChange={(on) =>
                    update("local_llm_think", on ? "true" : "false")
                  }
                />
              }
            />
          </>
        )}

        <Row
          label={t`Default template`}
          description={
            onOpenTemplates && (
              <button
                type="button"
                onClick={onOpenTemplates}
                className="underline hover:text-[var(--color-text)]"
              >
                <Trans>Edit templates</Trans>

              </button>
            )
          }
          control={
            <Select
              value={s.default_summary_preset}
              onChange={(v) => update("default_summary_preset", v)}
              options={templateOptions(templates, activeWorkspaceId, orgs).map(({ value, label }) => ({ value, label }))}
            />
          }
        />
      </Section>
    </>
  );
}

/**
 * The summary or chat provider `local_only` leaves in force: the stored one when
 * it may run on this Mac, else the local server. The backend moves the setting
 * the same way when the policy arrives (`apply_local_only`).
 */
export function enforcedLlmProvider(stored: string, customBaseUrl: string, local: string): string {
  if (stored === "local" || stored === "ollama") return stored;
  if (stored === "custom" && allowedUnderLocalOnly("custom", customBaseUrl.trim() || null)) return stored;
  return local;
}
