import { useEffect, useState } from "react";
import { Download, Globe, Plus, RefreshCw, Users, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Disclosure } from "../components/Disclosure";
import { Section } from "../components/Section";
import { Toggle } from "../components/Toggle";
import { Segmented } from "../components/Segmented";
import { RenameYouRow } from "../components/RenameYouRow";
import { CleanModelRow } from "../components/CleanModelRow";
import { ThresholdRow } from "../components/ThresholdRow";
import { StatusChip } from "../components/StatusChip";
import { TranscriberPicker } from "../components/TranscriberPicker";
import { DeleteModelButton, DownloadModelButton, InUseMark, ModelRow } from "../components/ModelRow";
import { formatBytes } from "../components/format";
import { ManagedBadge } from "../ManagedRow";
import { Select } from "../../../components/ui/Select";
import { Combobox } from "../../../components/ui/Combobox";
import { Flag, FlagStack } from "../../../components/ui/Flag";
import { InlineProgress } from "../../../components/ui/InlineProgress";
import { AddKeyChip, ApiKeyRow } from "../../../components/provider/ApiKeyRow";
import { CustomEndpointPopover } from "../../../components/provider/CustomEndpoint";
import { useKeyStored } from "../../../components/provider/useProviderKey";
import type { DiarizeEngine, ProviderConfig } from "../../../lib/ipc";
import {
  DIARIZE_ENGINE_LABEL,
  DIARIZE_ENGINES,
  DIARIZE_MODEL_BYTES,
  downloadProgress,
  selectedDiarizeEngine,
} from "../../../lib/diarizeEngine";
import { LOCAL_MODEL_DESCRIPTIONS } from "../../../lib/localModelDescriptions";
import { languageName, useLanguagesByName } from "../../../lib/languages";
import { useLocalOnly, useWorkspaceScope } from "../../../lib/orgPolicy";
import { summaryProviderConfigured } from "../../../lib/setupStatus";
import {
  modelsInUse,
  OTHER_LANGUAGES,
  transcriberRows,
  whisperQuality,
  type TranscriberRow,
} from "../../../lib/transcribers";
import { TRANSCRIBE_KEY_PROVIDERS } from "../../../lib/providers";
import { WHISPER_PRESETS } from "../types";
import type { SettingsHook } from "../useSettings";

type Props = Pick<
  SettingsHook,
  | "s"
  | "update"
  | "transcribeConfig"
  | "removeLanguageOverride"
  | "chooseTranscriber"
  | "addLanguage"
  | "setWhisperQuality"
  | "setCustomEndpoint"
  | "pending"
  | "local"
  | "downloadModel"
  | "cancelDownload"
  | "deleteModel"
  | "diarize"
  | "pendingEngine"
  | "chooseEngine"
  | "downloadDiarize"
  | "deleteDiarize"
> & { onOpenSummaries?: () => void };

/** Whether the summary provider is set up, which the model passes run on. */
function useSummaryReady(s: SettingsHook["s"]): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void summaryProviderConfigured(s.summary_provider).then((r) => live && setReady(r));
    return () => {
      live = false;
    };
  }, [s.summary_provider, s.local_llm_model, s.custom_base_url, s.custom_model]);
  return ready;
}

export function TranscriptionTab(props: Props) {
  const { s, update, transcribeConfig, local, diarize, onOpenSummaries } = props;
  const { t, i18n } = useLingui();
  const languages = useLanguagesByName();
  const { managed, known } = useLocalOnly();
  const workspaceScope = useWorkspaceScope();
  const summaryReady = useSummaryReady(s);

  // A provider's key is read only once a row uses it: a read is a Keychain
  // prompt on a fresh Mac.
  const uses = (p: string) =>
    !managed &&
    [transcribeConfig.default, ...Object.values(transcribeConfig.per_language)].some((c) => c.provider === p);
  const keys = {
    openai: useKeyStored("openai", { enabled: known && uses("openai") }),
    deepgram: useKeyStored("deepgram", { enabled: known && uses("deepgram") }),
    groq: useKeyStored("groq", { enabled: known && uses("groq") }),
  };

  const rows = transcriberRows({
    config: transcribeConfig,
    models: local.models,
    downloading: local.downloading,
    pending: props.pending,
    keys,
    customBaseUrl: s.custom_base_url,
    localOnly: managed !== null,
    languageName,
    customLabel: t`Custom endpoint`,
  });
  const quality = whisperQuality(transcribeConfig, local.models);
  const customModel =
    rows.map((r) => r.cfg).find((c): c is Extract<ProviderConfig, { provider: "custom" }> => c.provider === "custom")
      ?.model ?? "";
  const engine = selectedDiarizeEngine(s.diarize_model);
  const inUse = modelsInUse(
    rows.map((r) => r.cfg),
    engine,
  );
  const busy = Object.keys(local.downloading).length > 0;
  const onDisk = local.models.filter((m) => m.downloaded);
  const offDisk = local.models.filter((m) => !m.downloaded);
  const speakerOnDisk = DIARIZE_ENGINES.filter((e) => diarize[e].status?.downloaded);
  const speakerOffDisk = DIARIZE_ENGINES.filter((e) => !diarize[e].status?.downloaded);
  const description = (id: string) => {
    const d = LOCAL_MODEL_DESCRIPTIONS[id];
    return d ? i18n._(d) : undefined;
  };
  return (
    <>
      <Section title={t`Transcription`} scope={workspaceScope}>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-2.5">
          <div className="text-sm">
            <Trans>Language for new notes</Trans>
          </div>
          <Select
            value={s.language}
            onChange={(v) => update("language", v)}
            ariaLabel={t`Language for new notes`}
            triggerIcon={<LanguageMark language={s.language} />}
            options={languages.map((l) => ({ value: l.value, label: l.label, icon: <LanguageMark language={l.value} /> }))}
          />
        </div>
        <div>
          <div className="flex items-center gap-2 pt-3 pb-0.5 text-sm">
            <Trans>Who transcribes</Trans>
            {managed && <ManagedBadge source={managed.source} reason={managed.reason} label={t`On this Mac only`} />}
          </div>
          <div className="divide-y divide-[var(--color-line)] border-b border-[var(--color-line)]">
            {rows.map((row) => (
              <TranscriberRowView
                key={row.key || "other"}
                row={row}
                props={props}
                cloud={!managed}
                preset={quality}
                customModel={customModel}
              />
            ))}
          </div>
          <AddLanguage
            existing={Object.keys(transcribeConfig.per_language)}
            onAdd={(l) => void props.addLanguage(l)}
          />
        </div>
      </Section>

      <Section title={t`Models on this Mac`}>
        {onDisk.map((m) => (
          <ModelRow
            key={m.id}
            name={m.label}
            title={description(m.id)}
            badge={<FlagStack model={m} />}
            size={formatBytes(m.sizeBytes ?? m.sizeBytesHint)}
            action={
              inUse.has(m.id) ? (
                <InUseMark />
              ) : (
                <DeleteModelButton name={m.label} onClick={() => void props.deleteModel(m.id)} />
              )
            }
          />
        ))}
        {speakerOnDisk.map((e) => (
          <ModelRow
            key={e}
            name={DIARIZE_ENGINE_LABEL[e]}
            badge={<SpeakerMark />}
            size={formatBytes(diarize[e].status?.sizeBytes ?? DIARIZE_MODEL_BYTES[e])}
            action={
              inUse.has(e) ? (
                <InUseMark />
              ) : e === "community1" ? null : (
                <DeleteModelButton name={DIARIZE_ENGINE_LABEL[e]} onClick={() => void props.deleteDiarize(e)} />
              )
            }
          />
        ))}
        {(offDisk.length > 0 || speakerOffDisk.length > 0) && (
          <Disclosure
            label={t`More models`}
            icon={<Download size={14} strokeWidth={1.8} aria-hidden />}
            className="py-2.5"
            contentClassName="mt-1.5 divide-y divide-[var(--color-line)]"
          >
            {offDisk.map((m) => {
              const progress = local.downloading[m.id];
              const name = m.label;
              return (
                <ModelRow
                  key={m.id}
                  name={m.label}
                  title={description(m.id)}
                  badge={<FlagStack model={m} />}
                  size={
                    progress ? (
                      <InlineProgress
                        percent={progress.total ? Math.round((progress.received / progress.total) * 100) : null}
                        label={t`Downloading ${name}`}
                        onCancel={() => void props.cancelDownload(m.id)}
                      />
                    ) : (
                      formatBytes(m.sizeBytesHint)
                    )
                  }
                  action={
                    progress ? null : (
                      <DownloadModelButton name={m.label} disabled={busy} onClick={() => void props.downloadModel(m.id)} />
                    )
                  }
                />
              );
            })}
            {speakerOffDisk.map((e) => (
              <SpeakerModelToDownload key={e} engine={e} props={props} />
            ))}
          </Disclosure>
        )}
      </Section>

      {summaryReady === false && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <p className="flex-[1_1_220px] text-[13px] text-[var(--color-text-muted)]">
            <Trans>Fixing speaker changes and cleaning transcripts require a summary provider.</Trans>
          </p>
          <button className="nd-btn" type="button" onClick={onOpenSummaries}>
            <Trans>Set up summaries</Trans>
          </button>
        </div>
      )}
      <Section title={t`Speaker labels`}>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-2.5">
          <div className="text-sm">
            <Trans>Engine</Trans>
          </div>
          <div className="flex items-center gap-3">
            {props.pendingEngine && diarize[props.pendingEngine].downloading && (
              <DiarizeProgress engine={props.pendingEngine} props={props} />
            )}
            <Select
              value={engine}
              onChange={(v) => void props.chooseEngine(v as DiarizeEngine)}
              ariaLabel={t`Speaker label engine`}
              options={DIARIZE_ENGINES.map((e) => ({ value: e, label: DIARIZE_ENGINE_LABEL[e] }))}
            />
          </div>
        </div>
        <ToggleRow
          label={t`Fix speaker changes`}
          checked={s.speaker_check !== "false"}
          onChange={(on) => update("speaker_check", on ? "true" : "false")}
        />
        <RenameYouRow />
      </Section>

      <Section title={t`Clean transcripts`}>
        <ToggleRow
          label={t`Clean transcripts`}
          checked={s.clean_transcripts !== "false"}
          onChange={(on) => update("clean_transcripts", on ? "true" : "false")}
        />
      </Section>

      <Disclosure label={t`Advanced`} className="pb-6" contentClassName="mt-4">
        <Section title={t`Models`}>
          {quality !== null && (
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-2.5">
              <div className="text-sm">
                <Trans>Whisper quality</Trans>
              </div>
              <Segmented
                label={t`Whisper quality`}
                size="sm"
                value={quality}
                onChange={(v) => void props.setWhisperQuality(v)}
                options={WHISPER_PRESETS.map((p) => ({ value: p.value, label: i18n._(p.label) }))}
              />
            </div>
          )}
          {s.clean_transcripts !== "false" && (
            <CleanModelRow
              provider={s.summary_provider}
              setting={s.clean_model}
              localBaseUrl={s.local_llm_base_url}
              onChange={(v) => update("clean_model", v)}
            />
          )}
          {s.developer_mode === "true" && (
            <ThresholdRow
              label={t`Community-1 clustering threshold`}
              description={t`Higher means more speakers. Default 0.5.`}
              value={s.community1_threshold}
              placeholder="0.5"
              onChange={(v) => update("community1_threshold", v)}
            />
          )}
        </Section>
        {known && !managed && (
          <Section title={t`API keys`}>
            {TRANSCRIBE_KEY_PROVIDERS.map((p) => (
              <ApiKeyRow key={p} provider={p} />
            ))}
          </Section>
        )}
        <Section title={t`Custom endpoint`}>
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-2.5">
            <div className="min-w-0 truncate text-sm">
              <Trans>Your server</Trans>
              {s.custom_base_url && (
                <span className="ml-2 text-[var(--color-text-muted)]">{s.custom_base_url}</span>
              )}
            </div>
            <CustomEndpointPopover baseUrl={s.custom_base_url} model={customModel} onSave={props.setCustomEndpoint}>
              <button type="button" className="nd-btn">
                <Trans>Set up</Trans>
              </button>
            </CustomEndpointPopover>
          </div>
        </Section>
      </Disclosure>
    </>
  );
}

function LanguageMark({ language }: { language: string }) {
  return language === "auto" ? (
    <Globe size={16} strokeWidth={1.8} className="shrink-0 text-[var(--color-text-muted)]" aria-hidden />
  ) : (
    <Flag language={language} size={16} />
  );
}

function SpeakerMark() {
  const { t } = useLingui();
  return (
    <span role="img" aria-label={t`Speaker labels`} className="inline-flex shrink-0">
      <Users size={17} strokeWidth={1.8} className="text-[var(--color-text-muted)]" aria-hidden />
    </span>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-2.5">
      <div className="text-sm">{label}</div>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function TranscriberRowView({
  row,
  props,
  cloud,
  preset,
  customModel,
}: {
  row: TranscriberRow;
  props: Props;
  cloud: boolean;
  preset: string | null;
  customModel: string;
}) {
  const { t } = useLingui();
  const other = row.key === OTHER_LANGUAGES;
  const onlyDefault = other && Object.keys(props.transcribeConfig.per_language).length === 0;
  const name = onlyDefault ? t`Default for all languages` : other ? t`Other languages` : languageName(row.key);
  return (
    <div className="flex flex-wrap items-center gap-2 py-2.5">
      {other ? (
        <Globe size={18} strokeWidth={1.6} className="shrink-0 text-[var(--color-text-muted)]" aria-hidden />
      ) : (
        <Flag language={row.key} />
      )}
      <div className="min-w-24 flex-1 text-sm">{name}</div>
      <RowStatusSlot row={row} props={props} customModel={customModel} />
      <TranscriberPicker
        row={row}
        models={props.local.models}
        downloading={props.local.downloading}
        cloud={cloud}
        preset={preset}
        customModel={customModel}
        ariaLabel={onlyDefault ? t`Default model for all languages` : other ? t`Model for other languages` : t`Model for ${name}`}
        onChoose={(cfg) => void props.chooseTranscriber(row.key, cfg)}
      />
      {onlyDefault ? null : other ? (
        <span className="nd-btn-icon nd-btn-icon-sm invisible max-[920px]:hidden" aria-hidden />
      ) : (
        <button
          type="button"
          onClick={() => void props.removeLanguageOverride(row.key)}
          aria-label={t`Remove ${name}`}
          className="nd-btn-icon nd-btn-icon-sm"
        >
          <X size={15} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </div>
  );
}

function RowStatusSlot({ row, props, customModel }: { row: TranscriberRow; props: Props; customModel: string }) {
  const { t } = useLingui();
  const status = row.status;
  if (!status) return null;
  switch (status.kind) {
    case "downloading":
      return <InlineProgress percent={status.percent} label={t`Downloading`} />;
    case "failed":
      return (
        <StatusChip
          tone="danger"
          icon={<RefreshCw size={13} strokeWidth={1.8} aria-hidden />}
          onClick={() => void props.downloadModel(status.modelId)}
        >
          <Trans>Try again</Trans>
        </StatusChip>
      );
    case "add_key":
      return <AddKeyChip provider={status.provider} />;
    case "set_up":
      return (
        <CustomEndpointPopover
          baseUrl={props.s.custom_base_url}
          model={row.cfg.provider === "custom" ? row.cfg.model : customModel}
          onSave={props.setCustomEndpoint}
        >
          <StatusChip>
            <Trans>Set up</Trans>
          </StatusChip>
        </CustomEndpointPopover>
      );
  }
}

function AddLanguage({ existing, onAdd }: { existing: string[]; onAdd: (language: string) => void }) {
  const { t } = useLingui();
  const languages = useLanguagesByName().filter((l) => l.value !== "auto" && !existing.includes(l.value));
  const [query, setQuery] = useState<string | null>(null);

  if (query === null) {
    return (
      <div className="py-2.5">
        <button type="button" onClick={() => setQuery("")} className="nd-btn">
          <Plus size={14} strokeWidth={1.8} aria-hidden />
          <Trans>Choose a model for a language</Trans>
        </button>
      </div>
    );
  }
  const q = query.trim().toLocaleLowerCase();
  const matches = languages.filter(
    (l) => !q || l.label.toLocaleLowerCase().includes(q) || l.native?.toLocaleLowerCase().includes(q),
  );
  function commit(value: string) {
    setQuery(null);
    const picked = languages.find((l) => l.value === value) ?? (matches.length === 1 ? matches[0] : undefined);
    if (picked) onAdd(picked.value);
  }
  return (
    // Escape ends the search only; the Settings dialog closes on any Escape
    // that reaches the window.
    <div className="py-2.5" onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}>
      <Combobox
        autoFocus
        value={query}
        onValueChange={setQuery}
        options={matches.map((l) => ({
          value: l.value,
          label: l.label,
          content: (
            <span className="flex items-center gap-2.5">
              <Flag language={l.value} size={16} />
              {l.label}
            </span>
          ),
        }))}
        preselect={q ? matches[0]?.value : undefined}
        onCommit={commit}
        onCancel={() => setQuery(null)}
        placeholder={t`Search languages`}
        aria-label={t`Choose a model for a language`}
        listLabel={t`Languages`}
        spellCheck={false}
        className="w-64 text-sm px-3 py-1.5 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] [--flag-ring:var(--color-canvas)]"
      />
    </div>
  );
}

function DiarizeProgress({ engine, props }: { engine: DiarizeEngine; props: Props }) {
  const d = props.diarize[engine];
  const { label, value } = downloadProgress(d.phase, d.fraction);
  return <InlineProgress percent={value === null ? null : Math.round(value * 100)} label={label} />;
}

function SpeakerModelToDownload({ engine, props }: { engine: DiarizeEngine; props: Props }) {
  const d = props.diarize[engine];
  const name = DIARIZE_ENGINE_LABEL[engine];
  return (
    <ModelRow
      name={name}
      badge={<SpeakerMark />}
      size={
        d.downloading ? (
          <DiarizeProgress engine={engine} props={props} />
        ) : d.error ? (
          <StatusChip
            tone="danger"
            icon={<RefreshCw size={13} strokeWidth={1.8} aria-hidden />}
            onClick={() => void props.downloadDiarize(engine)}
            title={d.error}
          >
            <Trans>Try again</Trans>
          </StatusChip>
        ) : (
          formatBytes(DIARIZE_MODEL_BYTES[engine])
        )
      }
      action={
        d.downloading || d.error ? null : (
          <DownloadModelButton name={name} onClick={() => void props.downloadDiarize(engine)} />
        )
      }
    />
  );
}
