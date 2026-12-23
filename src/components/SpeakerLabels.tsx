import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarDays, User } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { extractSpeakerLabels } from "../lib/speakers";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "./ui/Menu";
import { cn } from "../lib/cn";
import { Combobox, type ComboboxOption } from "./ui/Combobox";
import {
  caseVariantTarget,
  suggestSpeakerLabels,
  type SpeakerSuggestion,
  type SpeakerSuggestionSource,
} from "../lib/speakerSuggest";
import { isPerRecordingLabel } from "../lib/crossNoteRename";

// The speakers above the transcript, one quiet name each. Clicking a name
// renames it inline, and the other speakers on the note are offered below the
// input as merges. A merge IS a rename whose target is an already-existing
// label (#23) — both surface through the single `onRename(oldLabel, newLabel)`
// callback, which the parent wires to the transcript rewrite + backend
// timeline rename.
//
// Extracted from Note.tsx so the strip can be unit-tested in isolation
// (see SpeakerLabels.test.tsx).

export const SPEAKER_COLORS = [
  "var(--color-interactive)",
  "var(--color-success)",
  "var(--color-warning)",
  "var(--color-speaker-4)",
];

export function speakerColorMap(labels: string[]): Map<string, string> {
  const map = new Map<string, string>();
  labels.forEach((label, i) => {
    map.set(label, SPEAKER_COLORS[i % SPEAKER_COLORS.length]);
  });
  return map;
}

export function SpeakerLabels({
  transcript,
  onRename,
  onRenameEverywhere,
  otherNotesWithLabel,
  readOnly,
  suggestions,
  readInvited,
}: {
  transcript: string;
  // Both rename and merge report through here. For a merge, `newLabel` is
  // an already-existing label from the strip.
  onRename: (oldLabel: string, newLabel: string) => void;
  /**
   * Rename this speaker in every note that names them (#116 part 2), this one
   * included. Offered only for labels `otherNotesWithLabel` reports elsewhere.
   */
  onRenameEverywhere?: (oldLabel: string, newLabel: string) => void;
  /** Per label: how many OTHER notes carry it. Absent → no sweep is offered. */
  otherNotesWithLabel?: Record<string, number>;
  readOnly?: boolean;
  /** Omitted → the rename input is plain free text, exactly as before. */
  suggestions?: SpeakerSuggestionSource;
  /** Reads the names on the meeting's invitation, each time a name is opened.
   *  Has to be the same function on every render. */
  readInvited?: () => Promise<string[]>;
}) {
  const labels = useMemo(() => extractSpeakerLabels(transcript), [transcript]);
  const colors = useMemo(() => speakerColorMap(labels), [labels]);
  // Only render the strip when there are 2+ unique speakers — solo
  // monologues don't need management UI. This also means the strip
  // disappears the moment a merge collapses the count back to 1.
  if (labels.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-0.5 mb-2 -ml-2">
      {labels.map((label) => (
        <SpeakerChip
          key={label}
          label={label}
          color={colors.get(label) ?? SPEAKER_COLORS[0]}
          otherLabels={labels.filter((l) => l !== label)}
          colors={colors}
          onRename={(next) => onRename(label, next)}
          onRenameEverywhere={
            onRenameEverywhere ? (next) => onRenameEverywhere(label, next) : undefined
          }
          otherNoteCount={otherNotesWithLabel?.[label] ?? 0}
          onMerge={(target) => onRename(label, target)}
          readOnly={readOnly}
          suggestions={suggestions}
          readInvited={readInvited}
          inNoteLabels={labels}
        />
      ))}
    </div>
  );
}

function SpeakerChip({
  label,
  color,
  otherLabels,
  colors,
  onRename,
  onRenameEverywhere,
  otherNoteCount,
  onMerge,
  readOnly,
  suggestions,
  readInvited,
  inNoteLabels,
}: {
  label: string;
  color: string;
  otherLabels: string[];
  colors: Map<string, string>;
  onRename: (next: string) => void;
  onRenameEverywhere?: (next: string) => void;
  /** How many OTHER notes carry this label. 0 → nothing to choose between. */
  otherNoteCount: number;
  onMerge: (target: string) => void;
  readOnly?: boolean;
  suggestions?: SpeakerSuggestionSource;
  readInvited?: () => Promise<string[]>;
  inNoteLabels: string[];
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  // The name is chosen but the scope isn't yet (#116 part 2). Holding it here
  // rather than in a modal is what makes the choice itself the commit.
  const [pendingName, setPendingName] = useState<string | null>(null);

  // Snap the draft back to the canonical label whenever the underlying
  // label changes (e.g. diarize replaced the transcript and our label
  // was re-derived).
  useEffect(() => {
    setDraft(label);
    setPendingName(null);
  }, [label]);

  const invited = useInvited(editing, readInvited);
  const ranked = useMemo(
    () =>
      suggestSpeakerLabels({
        query: draft,
        stats: suggestions?.stats ?? [],
        roster: suggestions?.roster,
        invited: invited ?? [],
        inNoteLabels,
        renaming: label,
      }),
    [suggestions, invited, draft, inNoteLabels, label],
  );

  const dot = (name: string) => <SpeakerDot color={colors.get(name) ?? SPEAKER_COLORS[0]} />;
  const rows: NameRow[] = ranked.map((s) => ({
    name: s.label,
    fullName: s.fullName,
    mark: s.inNote ? dot(s.label) : KIND_MARK[s.kind],
    merges: s.inNote,
  }));

  // The note's other speakers, as merges, unless a suggestion already names
  // them. All of them while the name is untouched, then those the text matches.
  const query = draft.trim().toLowerCase();
  const suggested = new Set(ranked.map((s) => s.label.toLowerCase()));
  for (const target of otherLabels) {
    if (suggested.has(target.toLowerCase())) continue;
    if (draft !== label && !target.toLowerCase().includes(query)) continue;
    rows.push({ name: target, mark: dot(target), merges: true });
  }
  const marked = rows.some((row) => row.mark);
  const options: ComboboxOption[] = rows.map((row) => ({
    value: row.name,
    label: row.fullName ? `${row.name}, ${row.fullName}` : row.name,
    content: <NameRowContent {...row} marked={marked} />,
  }));

  // Enter normally commits exactly what was typed. The one exception is a pure
  // case/diacritic variant of a name that already exists — "åse" beside "Åse" is
  // never a deliberate second person.
  const preselect = caseVariantTarget(draft, ranked) ?? undefined;

  // A sweep is only ever offered for a real name. `Speaker 1` and `You` mean a
  // DIFFERENT person in every recording, so renaming them across notes writes
  // false attribution — in a workspace, into a teammate's meeting.
  const canSweep =
    !!onRenameEverywhere && otherNoteCount > 0 && !isPerRecordingLabel(label);

  function commit(next: string) {
    setEditing(false);
    const trimmed = next.trim();
    if (!trimmed || trimmed === label) {
      setDraft(label);
      return;
    }
    // Into another speaker on this note: a merge, which is this note's alone.
    if (otherLabels.includes(trimmed)) {
      onMerge(trimmed);
      return;
    }
    // With other notes carrying this label, the scope is a real question and the
    // answer is the commit. With none, asking would be a pointless extra click.
    if (canSweep) {
      setPendingName(trimmed);
      return;
    }
    onRename(trimmed);
  }

  const noteCount = otherNoteCount + 1;

  function cancelScope() {
    setPendingName(null);
    setDraft(label);
  }

  // Read-only (viewer): a static, non-interactive pill — no click-to-rename,
  // no merge.
  if (readOnly) {
    return (
      <span className={nameClass}>
        <SpeakerDot color={color} />
        {label}
      </span>
    );
  }

  if (pendingName !== null) {
    // The name is chosen; the scope is the remaining question. Two choices, no
    // modal and no destructive default — picking one IS the commit, the same
    // reasoning the merge menu uses (#23). A modal with per-note checkboxes was
    // rejected as turning a data cleanup into a per-note editing session.
    //
    // A `Menu` rather than a `Popover`: this is a list of choices, so Radix's
    // arrow-key roving and `menuitem` semantics come free (CLAUDE.md). The pill
    // itself is the trigger, so the menu anchors where the rename happened.
    return (
      <Menu open onOpenChange={(next) => !next && cancelScope()}>
        <MenuTrigger asChild>
          <button type="button" className={cn(nameClass, "bg-[var(--color-pill-hover)]")}>
            <SpeakerDot color={color} />
            {pendingName}
          </button>
        </MenuTrigger>
        <MenuContent
          aria-label={t`Rename ${label} to ${pendingName}`}
          className="bg-[var(--color-surface)]"
        >
          <MenuLabel>
            {label} → {pendingName}
          </MenuLabel>
          <MenuItem
            onSelect={() => {
              setPendingName(null);
              onRename(pendingName);
            }}
          >
            <Trans>Rename here only</Trans>
          </MenuItem>
          <MenuItem
            onSelect={() => {
              setPendingName(null);
              onRenameEverywhere?.(pendingName);
            }}
          >
            {/* This note plus the others, because that is what the sweep
                actually rewrites. */}
            <Trans>Rename in all {noteCount} notes</Trans>
          </MenuItem>
        </MenuContent>
      </Menu>
    );
  }

  if (editing) {
    // The input replaces the pill in place, with the suggestion list anchored
    // below it (#116) — no new trigger, and free text keeps working by default
    // rather than by exception.
    //
    // size= sets the visible character width, so the input width tracks the
    // typed text. Floor at 3 so the pill never collapses to nothing mid-edit.
    return (
      <span className={cn(nameClass, "bg-[var(--color-pill-hover)]")}>
        <SpeakerDot color={color} />
        <Combobox
          value={draft}
          onValueChange={setDraft}
          options={invited ? options : []}
          preselect={preselect}
          onCommit={commit}
          onCancel={() => {
            setDraft(label);
            setEditing(false);
          }}
          aria-label={t`Rename ${label}`}
          autoFocus
          listLabel={t`Speaker names`}
          size={Math.max(draft.length, 3)}
          className="bg-transparent cursor-text outline-none"
        />
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title={otherLabels.length > 0 ? t`Rename, or merge into another speaker` : t`Rename`}
      className={cn(nameClass, "cursor-pointer hover:bg-[var(--color-pill-hover)]")}
    >
      <SpeakerDot color={color} />
      {label}
    </button>
  );
}

/** How long the list waits for the calendar. */
const INVITED_WAIT_MS = 300;

/** Who is invited, read when `editing` starts. `null` until that is known, which
 *  is once and for all: a list that changed while it is up would move under the
 *  pointer. */
function useInvited(editing: boolean, read?: () => Promise<string[]>): string[] | null {
  const [invited, setInvited] = useState<string[] | null>(null);
  useEffect(() => {
    if (!editing || !read) return;
    let waiting = true;
    const settle = (names: string[]) => {
      if (waiting) setInvited(names);
      waiting = false;
    };
    const timer = window.setTimeout(() => settle([]), INVITED_WAIT_MS);
    read().then(settle, () => settle([]));
    return () => {
      waiting = false;
      window.clearTimeout(timer);
      setInvited(null);
    };
  }, [editing, read]);
  return read ? invited : NOBODY;
}

const NOBODY: string[] = [];

type NameRow = {
  name: string;
  /** Who the name is, where it is a first name. */
  fullName?: string;
  mark?: ReactNode;
  /** Picking it folds two of the note's speakers into one. */
  merges: boolean;
};

/** What marks a name by where it comes from. One you have used has no mark, so
 *  a member you have never named doesn't read as one. */
const KIND_MARK: Record<SpeakerSuggestion["kind"], ReactNode> = {
  used: null,
  member: <User size={12} strokeWidth={1.75} aria-hidden className="opacity-60" />,
  invited: <CalendarDays size={12} strokeWidth={1.75} aria-hidden className="opacity-60" />,
};

/** Every row reads "@Name", so a name in the input without an "@" is visibly a
 *  new one. The names line up when any row is `marked`. */
function NameRowContent({ name, fullName, mark, merges, marked }: NameRow & { marked: boolean }) {
  return (
    <>
      {marked && <span className="grid w-3 shrink-0 place-items-center">{mark}</span>}
      <span>@{name}</span>
      {fullName && <span className="text-[color:var(--color-text-muted)]">{fullName}</span>}
      {merges && (
        <span className="ml-auto text-[11px] opacity-60">
          <Trans>Merge</Trans>
        </span>
      )}
    </>
  );
}

const nameClass =
  "inline-flex items-center gap-1.5 h-7 max-w-full pl-2 pr-2.5 rounded-full text-[13px] text-[var(--color-text)] transition-colors";

function SpeakerDot({ color }: { color: string }) {
  return <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />;
}
