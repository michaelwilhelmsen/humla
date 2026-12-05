import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { ipc } from "../lib/ipc";
import { useNotesStore } from "../lib/store";
import { NO_FILTER, filterActive, indexById, matchesFilter } from "../lib/noteList";
import { searchNotes, searchTerms } from "../lib/noteSearch";
import { useNoteListParams, useWellScroll } from "../lib/noteListParams";
import { NoteCard } from "../components/NoteCard";
import { NoteFilters } from "../components/NoteFilters";
import { useCloudStore } from "../lib/cloud";
import { NoteBulkActions, useNoteSelection } from "../components/NoteSelection";
import { NoMatches } from "../components/NoMatches";
import { setNoteSort, sortNotes, useNoteSort } from "../lib/noteSort";

export function AllNotes() {
  const navigate = useNavigate();
  const { query, filter, setFilter, clearQuery } = useNoteListParams();
  const well = useWellScroll();
  const notes = useNotesStore((s) => s.notes);
  const folders = useNotesStore((s) => s.folders);
  const clients = useNotesStore((s) => s.clients);
  const upsert = useNotesStore((s) => s.upsertLocal);
  const myId = useCloudStore((s) => s.status.user?.id ?? null);
  const recorded = useNotesStore((s) => s.recordedNoteIds);
  const sort = useNoteSort();

  const sorted = useMemo(() => sortNotes(notes, sort), [notes, sort]);
  const folderById = useMemo(() => indexById(folders), [folders]);
  const clientById = useMemo(() => indexById(clients), [clients]);

  const filtered = useMemo(
    () =>
      sorted.filter((n) =>
        matchesFilter(n, filter, { recorded: recorded.has(n.id), myId }),
      ),
    [sorted, filter, recorded, myId],
  );
  const hits = useMemo(() => searchNotes(filtered, query), [filtered, query]);
  const terms = useMemo(() => searchTerms(query), [query]);
  // Visual order of the currently-rendered cards — the source of truth for
  // Shift-click range selection.
  const orderedIds = useMemo(() => hits.map((h) => h.note.id), [hits]);
  const total = sorted.length;
  const shown = hits.length;
  const selection = useNoteSelection(orderedIds);
  const { selected } = selection;

  async function newNote() {
    const note = await ipc.createNote();
    upsert(note);
    navigate(`/note/${note.id}`);
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* One scrolling well: the grid runs under a translucent title bar. New
          note + theme toggle live in the floating TopBar (top-right). */}
      <div
        ref={well.ref}
        onScroll={well.onScroll}
        className="flex-1 overflow-y-auto nd-well flex flex-col"
      >
        <div className="nd-well-bar shrink-0">
          <div className="max-w-[1180px] mx-auto w-full px-8 pt-14 pb-3">
            <div className="flex items-center gap-3 px-1">
              <h1 className="nd-heading truncate">All notes</h1>
              {/* The count follows the filter: with one on, the total behind
                  it is what says how much is being hidden. */}
              <span className="text-[14px] text-[var(--color-text-muted)] tabular-nums shrink-0">
                {shown === total ? total : `${shown} of ${total}`}
              </span>
            </div>
            {total > 0 && (
              <div className="px-1 pt-2">
                <NoteFilters
                  value={filter}
                  onChange={setFilter}
                  clients={clients}
                  showUnfiled={folders.length > 0}
                  query={query}
                  onClearQuery={clearQuery}
                  sort={sort}
                  onSort={setNoteSort}
                />
              </div>
            )}
          </div>
        </div>

        {total === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-12">
            <div className="text-[var(--color-text-muted)] flex items-center gap-2">
              <span>Press</span>
              <kbd
                className="px-2 py-0.5 border border-[var(--color-line-visible)] rounded text-xs"
                style={{ fontFamily: "var(--font-code)" }}
              >
                ⌘N
              </kbd>
              <span>to start a new note</span>
            </div>
            <button onClick={newNote} className="nd-btn nd-btn-primary no-drag">
              <Plus size={15} strokeWidth={1.8} />
              New note
            </button>
          </div>
        ) : shown === 0 ? (
          <NoMatches
            message={
              !query
                ? "No notes match these filters."
                : filterActive(filter)
                  ? `No notes match “${query}” with these filters.`
                  : `No notes match “${query}”.`
            }
            filtered={filterActive(filter)}
            onClearFilters={() => setFilter(NO_FILTER)}
            onClearQuery={clearQuery}
          />
        ) : (
          // The grid clears the title bar's fade before the first row.
          <div className="max-w-[1180px] mx-auto w-full px-8 pt-6 pb-24">
            <ul className="nd-notegrid" data-search-results={query ? "" : undefined}>
              {hits.map(({ note: n, snippet }) => (
                <NoteCard
                  key={n.id}
                  note={n}
                  search={query ? { terms, snippet } : undefined}
                  folder={n.folder_id ? folderById.get(n.folder_id) : undefined}
                  client={n.client_id ? clientById.get(n.client_id) : undefined}
                  recorded={recorded.has(n.id)}
                  selected={selected.has(n.id)}
                  selectionActive={selected.size > 0}
                  onSelect={(e) => selection.select(n.id, e)}
                />
              ))}
            </ul>
          </div>
        )}
      </div>

      <NoteBulkActions selection={selection} />
    </div>
  );
}
