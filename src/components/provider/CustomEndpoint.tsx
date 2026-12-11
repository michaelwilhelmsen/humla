import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Btn } from "../../pages/settings/components/Btn";
import { Row } from "../../pages/settings/components/Section";
import { Combobox } from "../ui/Combobox";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/Popover";
import { selectTriggerClass } from "../ui/Select";
import { ipc, type CustomProbe } from "../../lib/ipc";
import { useProviderKey } from "./useProviderKey";

// The user's own OpenAI-compatible endpoint (#173): one base URL and an
// optional key, shared by summaries, chat and transcription. Each surface
// shows this card beside its own model field, so an edit here is an edit for
// all three.

const fieldClass =
  "text-sm px-3 py-1.5 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors";

type Report = { listing: CustomProbe; completion: CustomProbe } | { error: string };

const PROBE_COLOR: Record<CustomProbe["outcome"], string> = {
  ok: "text-[var(--color-success)]",
  failed: "text-[var(--color-danger)]",
  skipped: "text-[var(--color-text-muted)]",
};

function ProbeLine({ label, probe }: { label: string; probe: CustomProbe }) {
  return (
    <p className={`text-xs mt-1 break-words ${PROBE_COLOR[probe.outcome]}`}>
      <span className="font-medium">{label}:</span> {probe.message}
    </p>
  );
}

export function CustomEndpointCard({
  baseUrl,
  onBaseUrlChange,
  testModel,
}: {
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
  /** The model of the surface showing the card, which the Test's completion
   *  uses. Left out where the surface asks for no completions (transcription),
   *  and then the Test reports the listing alone. */
  testModel?: string;
}) {
  const { t } = useLingui();
  const key = useProviderKey("custom");
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<Report | null>(null);

  async function test() {
    // A key left typed but unsaved would otherwise be tested without, and an
    // endpoint whose listing is public would pass.
    if (key.draft.trim() && !(await key.save())) return;
    setTesting(true);
    setReport(null);
    try {
      setReport(await ipc.customEndpointTest(testModel));
    } catch (e) {
      setReport({ error: String(e) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="py-3.5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0">
          <div className="text-sm">
            <Trans>Base URL</Trans>
          </div>
          <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
            <Trans>
              Used exactly as typed: Humla adds <code>/chat/completions</code>, <code>/models</code>{" "}
              or <code>/audio/transcriptions</code> to it. Shared by summaries, chat and transcription.
            </Trans>
          </p>
        </div>
        <input
          type="url"
          value={baseUrl}
          onChange={(e) => onBaseUrlChange(e.target.value)}
          placeholder="https://openrouter.ai/api/v1"
          aria-label={t`Custom endpoint base URL`}
          spellCheck={false}
          className={`w-64 shrink-0 ${fieldClass}`}
        />
      </div>

      <div>
        <div className="text-sm">
          <Trans>API key</Trans>
        </div>
        <p className="text-xs text-[var(--color-text-muted)] mt-0.5 mb-2">
          <Trans>
            Optional, and kept in the Keychain. Sent as a bearer token; an endpoint that takes no
            key gets no Authorization header.
          </Trans>
        </p>
        <div className="flex gap-2">
          <input
            type="password"
            value={key.draft}
            onChange={(e) => key.setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && key.save()}
            placeholder={key.hasKey ? t`•••••••• stored` : t`Optional`}
            aria-label={t`Custom endpoint API key`}
            className={`flex-1 min-w-0 ${fieldClass}`}
          />
          <Btn onClick={key.save} disabled={!key.draft.trim()}>
            <Trans>Save</Trans>
          </Btn>
          {key.hasKey && (
            <Btn onClick={key.remove} aria-label={t`Remove key`}>
              <Trans>Remove</Trans>
            </Btn>
          )}
          <Btn onClick={test} disabled={!baseUrl.trim() || testing}>
            {testing ? t`Testing…` : t`Test`}
          </Btn>
        </div>
        {key.result?.ok === false && (
          <p className="text-xs text-[var(--color-danger)] mt-2 break-words">{key.result.message}</p>
        )}
        {report && "error" in report && (
          <p className="text-xs text-[var(--color-danger)] mt-2 break-words">{report.error}</p>
        )}
        {report && "listing" in report && (
          <div className="mt-1">
            <ProbeLine label={t`Model list`} probe={report.listing} />
            {testModel !== undefined && <ProbeLine label={t`Completion`} probe={report.completion} />}
          </div>
        )}
      </div>
    </div>
  );
}

// A gateway can list hundreds of models; only this many are offered at once,
// and typing narrows them.
const MAX_LISTED = 100;

/** A model on the custom endpoint: any typed id, with what the endpoint lists
 *  offered while typing. The listing is fetched when editing starts, so it
 *  always reflects the URL and key as they are now. */
export function CustomModelField({
  value,
  onChange,
  description,
}: {
  value: string;
  onChange: (model: string) => void;
  description: string;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [listed, setListed] = useState<string[]>([]);

  function start() {
    setDraft(value);
    setListed([]);
    setEditing(true);
    ipc
      .customListModels()
      .then(setListed)
      .catch(() => setListed([]));
  }

  function commit(next: string) {
    setEditing(false);
    const model = next.trim();
    if (model !== value) onChange(model);
  }

  // Untouched, the field shows the whole listing; once typed into, the matches.
  const query = draft.trim().toLowerCase();
  const matches = draft === value ? listed : listed.filter((m) => m.toLowerCase().includes(query));
  const options = editing ? matches.slice(0, MAX_LISTED).map((m) => ({ value: m })) : [];

  return (
    <Row
      label={t`Model`}
      description={description}
      control={
        editing ? (
          // Escape ends the edit only; the Settings dialog closes on any Escape
          // that reaches the window.
          <div onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}>
            <Combobox
              autoFocus
              value={draft}
              onValueChange={setDraft}
              options={options}
              onCommit={commit}
              onCancel={() => setEditing(false)}
              aria-label={t`Custom endpoint model`}
              listLabel={t`Models the endpoint lists`}
              spellCheck={false}
              className={`w-64 ${fieldClass}`}
            />
          </div>
        ) : (
          <button type="button" onClick={start} className={selectTriggerClass}>
            <span className={`truncate ${value ? "" : "text-[var(--color-text-muted)]"}`}>
              {value || t`Type a model…`}

            </span>
            <Pencil size={12} strokeWidth={1.8} className="shrink-0 text-[var(--color-text-muted)]" aria-hidden />
          </button>
        )
      }
    />
  );
}

/** The endpoint's base URL, a model on it and its key, in a popover opened
 *  from `children`. The URL is saved exactly as typed. */
export function CustomEndpointPopover({
  baseUrl,
  model,
  onSave,
  children,
}: {
  baseUrl: string;
  model: string;
  onSave: (baseUrl: string, model: string) => Promise<void> | void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const key = useProviderKey("custom");
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(baseUrl);
  const [draftModel, setDraftModel] = useState(model);

  function toggle(next: boolean) {
    if (next) {
      setUrl(baseUrl);
      setDraftModel(model);
    }
    setOpen(next);
  }

  async function save() {
    if (key.draft.trim() && !(await key.save())) return;
    await onSave(url, draftModel.trim());
    setOpen(false);
  }

  const label = "text-xs text-[var(--color-text-muted)]";
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={t`Custom endpoint`}
        className="w-[22rem] max-w-[22rem] p-3"
        onEscapeKeyDown={(e) => e.stopPropagation()}
      >
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className={`flex flex-col gap-1 ${label}`}>
            <Trans>Base URL</Trans>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://openrouter.ai/api/v1"
              spellCheck={false}
              autoFocus
              className={`text-[var(--color-text)] ${fieldClass}`}
            />
          </label>
          <label className={`flex flex-col gap-1 ${label}`}>
            <Trans>Model</Trans>
            <input
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              placeholder="elevenlabs/scribe-v2"
              spellCheck={false}
              className={`text-[var(--color-text)] ${fieldClass}`}
            />
          </label>
          <label className={`flex flex-col gap-1 ${label}`}>
            <Trans>API key</Trans>
            <input
              type="password"
              value={key.draft}
              onChange={(e) => key.setDraft(e.target.value)}
              placeholder={key.hasKey ? t`•••••••• stored` : t`Optional`}
              className={`text-[var(--color-text)] ${fieldClass}`}
            />
          </label>
          {key.result?.ok === false && (
            <p className="text-xs text-[var(--color-danger)] break-words">{key.result.message}</p>
          )}
          <button type="submit" className="nd-btn nd-btn-primary self-end">
            <Trans>Save</Trans>
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
