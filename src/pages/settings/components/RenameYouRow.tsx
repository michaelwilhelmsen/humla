import { useEffect, useMemo, useState } from "react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Row } from "./Section";
import { ipc, type Note } from "../../../lib/ipc";
import { useNotesStore } from "../../../lib/store";
import { useCloudStore } from "../../../lib/cloud";
import {
  notesIRecorded,
  notesWithSpeaker,
  renameOutcomeMessage,
  renameSpeakerAcrossNotes,
} from "../../../lib/crossNoteRename";

// The `You` case of the cross-note rename: mic chunks on remote calls carry the
// literal "You", a stored label that is never translated. The row shows only
// while a transcript still says "You", so it retires itself once used.

const YOU_LABEL = "You";

export function RenameYouRow() {
  const { t } = useLingui();
  const notes = useNotesStore((s) => s.notes);
  const replaceTranscript = useNotesStore((s) => s.replaceTranscript);
  const cloudName = useCloudStore((s) => s.status.user?.name ?? null);
  // A viewer can't write notes at all, so offering the sweep would rewrite every
  // pill optimistically and then fail every write (#116: "viewer gets none of
  // this").
  const isViewer = useCloudStore((s) => s.status.current_workspace?.role === "viewer");
  const myUserId = useCloudStore((s) => s.status.user?.id);
  const [name, setName] = useState<string | null>(null);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "running" }
    | { kind: "done"; message: string; retryable: Note[] }
  >({ kind: "idle" });
  /** How many notes the run in progress (or just finished) covered. */
  const [ranAgainst, setRanAgainst] = useState(0);

  // Counted from transcript text, so the number on the button cannot be a lie —
  // `notes.speakers` is only written by `reindex_note` and can be stale.
  //
  // **Scoped to notes I recorded**, which is the whole basis for touching `You`
  // at all: it means "whoever held the mic", so it only resolves to me inside my
  // own recordings. In a teammate's recording `You` is *them*, and rewriting it
  // to my name writes false attribution into their meeting.
  const affected = useMemo(
    () => notesWithSpeaker(notesIRecorded(notes, myUserId), YOU_LABEL),
    [notes, myUserId],
  );

  // `user_display_name` → workspace account name → macOS full name. Resolved in
  // Rust so the chain lives in one place; the cloud half is passed in because
  // the store already holds it and a text field must not wait on the network.
  useEffect(() => {
    let live = true;
    ipc
      .speakerDefaultName(cloudName)
      .then((n) => live && setName(n ?? ""))
      .catch(() => live && setName(""));
    return () => {
      live = false;
    };
  }, [cloudName]);

  // Nothing to repair → no row at all. Also hidden until the prefill resolves,
  // so the field never flickers from empty to a name.
  //
  // `state.kind === "idle"` is what keeps the confirmation visible: the
  // optimistic store update empties `affected` the moment the sweep starts, so
  // retiring on the count alone would unmount the row mid-run and the user would
  // never learn whether it worked. It retires on the next visit instead.
  if (isViewer || name === null) return null;
  if (affected.length === 0 && state.kind === "idle") return null;

  const target = name.trim();
  // Frozen once a run starts, for the same reason: the live count is on its way
  // to zero and the button must keep saying what it did.
  const count = state.kind === "idle" ? affected.length : ranAgainst;
  const shownTarget = target || "…";
  const retryCount = state.kind === "done" ? state.retryable.length : 0;


  async function run(targets: Note[]) {
    setRanAgainst(targets.length);
    setState({ kind: "running" });
    const outcome = await renameSpeakerAcrossNotes({
      notes: targets,
      oldLabel: YOU_LABEL,
      newLabel: target,
      onRewritten: replaceTranscript,
    });
    setState({
      kind: "done",
      message: renameOutcomeMessage(outcome),
      // The PRE-rewrite notes, kept so a retry has something to rewrite. The
      // store's copies already hold the optimistic rename, so they no longer
      // carry the old label and retrying off them would be a silent no-op.
      retryable: targets.filter((n) => outcome.failed.includes(n.id)),
    });
  }

  return (
    <Row label={t`Speaker labelled "${YOU_LABEL}"`}>
      <p className="text-xs text-[color:var(--color-text-muted)]">
        {t`${plural(count, {
          one: `# recording labels your side of the call "${YOU_LABEL}".`,
          other: `# recordings label your side of the call "${YOU_LABEL}".`,
        })}`}
      </p>
      <div className="flex items-center gap-2 mt-2">
        <input
          aria-label={t`Rename ${YOU_LABEL} to`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-w-0 flex-1 text-sm px-2.5 py-1.5 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors"
          placeholder={t`Your name`}
        />
        <button
          className="nd-btn shrink-0"
          onClick={() => void run(affected)}
          disabled={!target || state.kind === "running"}
        >
          {/* The exact string it will write, so nothing about this is a surprise. */}
          {state.kind === "running"
            ? t`Renaming…`
            : t`Rename ${YOU_LABEL} → ${shownTarget} in ${plural(count, { one: "# note", other: "# notes" })}`}
        </button>
      </div>
      {state.kind === "done" && (
        <p
          className={
            state.retryable.length > 0
              ? "text-xs text-[color:var(--color-warning-text)] mt-1"
              : "text-xs text-[color:var(--color-success)] mt-1"
          }
        >
          {state.message}
          {state.retryable.length > 0 && (
            <button className="nd-btn ml-2" onClick={() => void run(state.retryable)}>
              <Trans>Retry {retryCount}</Trans>
            </button>
          )}
        </p>
      )}
      <p className="text-xs text-[color:var(--color-text-muted)] mt-1">
        <Trans>Rewrites each transcript and its playback labels.</Trans>
      </p>
    </Row>
  );
}
