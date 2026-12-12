import { Fragment, type MouseEvent, type KeyboardEvent, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { Link, useLocation } from "react-router-dom";
import { Building2, Check, Folder as FolderIcon, Lock, Pause, Users } from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { type Client, type Folder, type Note } from "../lib/ipc";
import { formatNoteDate, noteExcerpt, noteState, NOTE_STATE_LABEL, type NoteState } from "../lib/noteList";
import { cn } from "../lib/cn";
import { noteActivity } from "../lib/noteActivity";
import { useRecordingStore } from "../lib/store";
import { formatTime, useCaptureElapsed } from "../lib/captureClock";
import { highlightSegments, SNIPPET_FIELD_LABEL, type SearchHit, type Segment } from "../lib/noteSearch";
import { type FromList } from "../lib/noteListParams";

// Selection intent reported to the parent. Only the shift flag matters (range
// vs toggle); works for a modifier-click, the checkbox, and the keyboard toggle.
export type SelectIntent = { shiftKey: boolean };

// The card carries no legend, so the colour is named rather than left to
// stand on its own.
// Recorded is the one state naming work left to do — audio with no text yet —
// so it takes the warning colour.
const STATE_COLOR: Record<NoteState, string> = {
  summarized: "var(--color-accent-text)",
  transcribed: "var(--color-interactive)",
  recorded: "var(--color-warning-text)",
  notes: "var(--color-text-muted)",
  empty: "var(--color-text-muted)",
};

// One note in a grid view (All notes, Folder). Nothing above the grid says
// when, so the card carries its own full date.
//
// A modifier-click selects instead of navigating: Cmd toggles, Shift extends a
// range. Ctrl is excluded — on macOS ctrl-click is the OS secondary click, so
// treating it as a selection modifier triple-fires. The checkbox is a sibling
// of the <Link>, never nested inside the anchor, so toggling it cannot
// navigate; Space on a focused card toggles too, leaving Enter to the link.
// Its own component so only the card whose capture this is pays the tick.
function LiveElapsed() {
  const elapsed = useCaptureElapsed();
  return <span className="tabular-nums opacity-80">{formatTime(elapsed)}</span>;
}

function Marked({ segments }: { segments: Segment[] }) {
  return (
    <>
      {segments.map((s, i) =>
        s.hit ? (
          <mark key={i} className="nd-hit">
            {s.text}
          </mark>
        ) : (
          <Fragment key={i}>{s.text}</Fragment>
        ),
      )}
    </>
  );
}

export function NoteCard({
  note,
  folder,
  client,
  recorded = false,
  selected = false,
  selectionActive = false,
  onSelect,
  search,
}: {
  note: Note;
  folder?: Folder;
  client?: Client;
  /** This note holds at least one recording session. */
  recorded?: boolean;
  selected?: boolean;
  /** True when any note in the view is selected. Forces every checkbox visible. */
  selectionActive?: boolean;
  onSelect?: (e: SelectIntent) => void;
  /** On a search result: the terms to mark, and the passage the match was found in. */
  search?: { terms: string[]; snippet: SearchHit["snippet"] };
}) {
  const { t, i18n } = useLingui();
  const title = note.title.trim() || t`Untitled`;
  const excerpt = noteExcerpt(note);
  const key = noteState(note, recorded);
  const state = { label: i18n._(NOTE_STATE_LABEL[key]), color: STATE_COLOR[key] };
  // `useShallow` because the helper builds a fresh object each call: without it
  // every card re-renders on every store tick.
  const activity = useRecordingStore(useShallow((s) => noteActivity(note.id, s)));
  const shown = activity ?? state;
  const checkboxShown = selected || selectionActive;
  // The checkbox's toggle fires via onChange (which carries no modifier flags),
  // so we stash the click's shift state here for the onChange to read.
  const shiftRef = useRef(false);
  // The list this card sits in, so a search started from the note runs there
  // and a note opened from search results opens on its match.
  const here = useLocation();
  const from: FromList = { list: here.pathname + here.search, field: search?.snippet?.field ?? null };

  function handleClick(e: MouseEvent) {
    if (onSelect && (e.metaKey || e.shiftKey)) {
      e.preventDefault();
      onSelect({ shiftKey: e.shiftKey });
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (onSelect && e.key === " ") {
      e.preventDefault();
      onSelect({ shiftKey: e.shiftKey });
    }
  }

  function handleCheckboxClick(e: MouseEvent) {
    shiftRef.current = e.shiftKey;
  }

  function handleCheckboxChange() {
    onSelect?.({ shiftKey: shiftRef.current });
    shiftRef.current = false;
  }

  return (
    <li className="nd-notecard group relative" data-selected={selected ? "true" : undefined}>
      <Link
        to={`/note/${note.id}`}
        state={from}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        aria-selected={selected}
        data-selected={selected ? "true" : undefined}
        className="flex-1 flex flex-col min-w-0 focus:outline-none"
      >
        <div className="text-xs text-[var(--color-text-muted)] tabular-nums">
          {formatNoteDate(note.created_at)}
        </div>
        {/* Room for the checkbox in the corner, so a long title can't run under it. */}
        <h3 className="mt-1.5 pr-7 text-[16.5px] font-semibold leading-[1.28] tracking-[-0.015em] text-[var(--color-text)] line-clamp-2">
          {search ? <Marked segments={highlightSegments(title, search.terms)} /> : title}
        </h3>
        {(search?.snippet || excerpt) && (
          <p className="mt-2 text-[13.5px] leading-[1.55] text-[var(--color-text-muted)] line-clamp-4">
            {search?.snippet ? (
              <>
                <span className="font-medium">{i18n._(SNIPPET_FIELD_LABEL[search.snippet.field])} · </span>
                <Marked segments={search.snippet.segments} />
              </>
            ) : search ? (
              <Marked segments={highlightSegments(excerpt, search.terms)} />
            ) : (
              excerpt
            )}
          </p>
        )}
        <div className="mt-auto pt-4 flex items-center gap-x-2.5 gap-y-1.5 flex-wrap text-xs">
          <span
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{ color: shown.color }}
          >
            {activity?.timed && !activity.animated ? (
              <Pause size={11} fill="currentColor" aria-hidden />
            ) : (
              <span
                aria-hidden
                className={cn("w-[6px] h-[6px] rounded-full shrink-0", activity?.animated && "rec-dot")}
                style={{ background: shown.color }}
              />
            )}
            {shown.label}
            {activity?.timed && <LiveElapsed />}
          </span>
          {note.private && note.workspace_id && (
            // Only inside a workspace: every Personal note is private, so the
            // glyph would say nothing there and appear on every card (#191).
            <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--color-text-muted)]">
              {note.shared_with?.length ? (
                <>
                  <Users size={12} strokeWidth={1.7} aria-hidden className="shrink-0 opacity-70" />
                  <span>{t`${plural(note.shared_with.length + 1, { one: "# person", other: "# people" })}`}</span>
                </>
              ) : (
                <>
                  <Lock size={12} strokeWidth={1.7} aria-hidden className="shrink-0 opacity-70" />
                  <span>
                    <Trans>Private</Trans>
                  </span>
                </>
              )}
            </span>
          )}
          {client && (
            <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--color-text-muted)]">
              <Building2 size={12} strokeWidth={1.7} aria-hidden className="shrink-0 opacity-70" />
              <span className="truncate max-w-[9rem]">{client.name}</span>
            </span>
          )}
          {folder && (
            <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--color-text-muted)]">
              <FolderIcon size={12} strokeWidth={1.7} aria-hidden className="shrink-0 opacity-70" />
              <span className="truncate max-w-[9rem]">{folder.name}</span>
            </span>
          )}
        </div>
      </Link>

      {onSelect && (
        // The native input is a transparent overlay filling a ~26px hit target;
        // the ring and check are painted on top and are pointer-transparent so
        // clicks reach it.
        <div
          className={cn(
            "absolute top-3.5 right-3.5 w-[26px] h-[26px] grid place-items-center transition-opacity duration-150",
            checkboxShown
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
          )}
        >
          <input
            type="checkbox"
            checked={selected}
            aria-label={t`Select ${title}`}
            data-shown={checkboxShown ? "true" : "false"}
            onClick={handleCheckboxClick}
            onChange={handleCheckboxChange}
            className="peer absolute inset-0 m-0 w-full h-full appearance-none opacity-0 cursor-pointer"
          />
          <span
            aria-hidden
            className={cn(
              "w-[18px] h-[18px] rounded-full border transition-colors pointer-events-none",
              "border-[var(--color-line-visible)] bg-[var(--color-surface)] peer-hover:border-[var(--color-text-muted)]",
              "peer-checked:border-[var(--color-accent-text)] peer-checked:bg-[var(--color-accent-text)]",
              "peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-accent-text)] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[var(--color-surface)]",
            )}
          />
          <Check
            aria-hidden
            size={12}
            strokeWidth={3}
            className="absolute opacity-0 peer-checked:opacity-100 text-[var(--color-canvas)] pointer-events-none"
          />
        </div>
      )}
    </li>
  );
}
