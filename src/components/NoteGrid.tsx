import { useLayoutEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useLingui } from "@lingui/react/macro";
import { type Note } from "../lib/ipc";
import { useNotesStore } from "../lib/store";
import { useCloudStore } from "../lib/cloud";
import { NO_FILTER, filterActive, indexById, matchesFilter } from "../lib/noteList";
import { searchNotes, searchTerms } from "../lib/noteSearch";
import { useNoteListParams } from "../lib/noteListParams";
import { sortNotes, useNoteSortStore } from "../lib/noteSort";
import { NoteCard } from "./NoteCard";
import { NoteFilters } from "./NoteFilters";
import { NoMatches, type NoMatchesScope } from "./NoMatches";
import { useNoteSelection } from "./NoteSelection";

// Where a list's scrolling well was, per list URL, so coming back to the same
// list from a note lands on the card it left from.
const wellScroll = new Map<string, number>();

function useWellScroll() {
  const { pathname, search } = useLocation();
  const list = pathname + search;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = wellScroll.get(list) ?? 0;
  }, [list]);
  return {
    ref,
    onScroll: (e: React.UIEvent<HTMLDivElement>) => wellScroll.set(list, e.currentTarget.scrollTop),
  };
}

/**
 * A note grid over `notes`: sorted, then narrowed by the filters and search in
 * the list's URL, with its selection and its scroll position.
 */
export function useNoteGrid(notes: Note[]) {
  const params = useNoteListParams();
  const { query, filter } = params;
  const well = useWellScroll();
  const sort = useNoteSortStore((s) => s.sort);
  const recorded = useNotesStore((s) => s.recordedNoteIds);
  const myId = useCloudStore((s) => s.status.user?.id ?? null);

  const sorted = useMemo(() => sortNotes(notes, sort), [notes, sort]);
  const filtered = useMemo(
    () => sorted.filter((n) => matchesFilter(n, filter, { recorded: recorded.has(n.id), myId })),
    [sorted, filter, recorded, myId],
  );
  const terms = useMemo(() => searchTerms(query), [query]);
  const hits = useMemo(() => searchNotes(filtered, terms), [filtered, terms]);
  // The cards in the order they are shown, which Shift-click ranges over.
  const orderedIds = useMemo(() => hits.map((h) => h.note.id), [hits]);
  const selection = useNoteSelection(orderedIds);

  return { ...params, well, sort, total: notes.length, hits, terms, selection };
}

export type NoteGrid = ReturnType<typeof useNoteGrid>;

/** "12", or "3 of 12" while filters or a search hide some. */
export function NoteGridCount({ grid }: { grid: NoteGrid }) {
  const { t } = useLingui();
  const shown = grid.hits.length;
  const total = grid.total;
  return (
    <span className="text-[14px] text-[var(--color-text-muted)] tabular-nums shrink-0">
      {shown === total ? total : t`${shown} of ${total}`}
    </span>
  );
}

export function NoteGridFilters({
  grid,
  showUnfiled,
  onSearchAll,
}: {
  grid: NoteGrid;
  showUnfiled: boolean;
  onSearchAll?: () => void;
}) {
  const clients = useNotesStore((s) => s.clients);
  const setSort = useNoteSortStore((s) => s.setSort);
  return (
    <div className="pt-2">
      <NoteFilters
        value={grid.filter}
        onChange={grid.setFilter}
        clients={clients}
        showUnfiled={showUnfiled}
        query={grid.query}
        onClearQuery={grid.clearQuery}
        onSearchAll={grid.hits.length || filterActive(grid.filter) ? onSearchAll : undefined}
        sort={grid.sort}
        onSort={setSort}
      />
    </div>
  );
}

/** The cards, or what to do when the filters and search left none. */
export function NoteGridResults({
  grid,
  scope,
  onSearchAll,
}: {
  grid: NoteGrid;
  scope: NoMatchesScope;
  onSearchAll?: () => void;
}) {
  const folders = useNotesStore((s) => s.folders);
  const clients = useNotesStore((s) => s.clients);
  const recorded = useNotesStore((s) => s.recordedNoteIds);
  const folderById = useMemo(() => indexById(folders), [folders]);
  const clientById = useMemo(() => indexById(clients), [clients]);
  const { query, hits, terms, selection } = grid;
  // In a folder the folder is the view, so a chip on every card would repeat the heading.
  const showFolder = scope === "all";

  if (hits.length === 0) {
    return (
      <NoMatches
        query={query}
        filtered={filterActive(grid.filter)}
        scope={scope}
        onClearFilters={() => grid.setFilter(NO_FILTER)}
        onClearQuery={grid.clearQuery}
        onSearchAll={onSearchAll}
      />
    );
  }

  return (
    // The grid clears the title bar's fade before the first row.
    <div className="max-w-[1180px] mx-auto w-full px-8 pt-2 pb-24">
      <ul className="nd-notegrid" data-search-results={query ? "" : undefined}>
        {hits.map(({ note: n, snippet }) => (
          <NoteCard
            key={n.id}
            note={n}
            search={query ? { terms, snippet } : undefined}
            folder={showFolder && n.folder_id ? folderById.get(n.folder_id) : undefined}
            client={n.client_id ? clientById.get(n.client_id) : undefined}
            recorded={recorded.has(n.id)}
            selected={selection.selected.has(n.id)}
            selectionActive={selection.selected.size > 0}
            onSelect={(e) => selection.select(n.id, e)}
          />
        ))}
      </ul>
    </div>
  );
}
