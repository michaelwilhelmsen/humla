import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { ipc } from "../lib/ipc";
import { useNotesStore } from "../lib/store";
import { NoteBulkActions } from "../components/NoteSelection";
import {
  NoteGridCount,
  NoteGridFilters,
  NoteGridResults,
  useNoteGrid,
} from "../components/NoteGrid";

export function AllNotes() {
  const navigate = useNavigate();
  const notes = useNotesStore((s) => s.notes);
  const folders = useNotesStore((s) => s.folders);
  const upsert = useNotesStore((s) => s.upsertLocal);
  const grid = useNoteGrid(notes);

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
        ref={grid.well.ref}
        onScroll={grid.well.onScroll}
        className="flex-1 overflow-y-auto nd-well flex flex-col"
      >
        <div className="nd-well-bar shrink-0">
          <div className="max-w-[1180px] mx-auto w-full px-8 pt-14 pb-3">
            <div className="flex items-center gap-3 px-1">
              <h1 className="nd-heading truncate">
                <Trans>All notes</Trans>
              </h1>
              <NoteGridCount grid={grid} />
            </div>
            {grid.total > 0 && <NoteGridFilters grid={grid} showUnfiled={folders.length > 0} />}
          </div>
        </div>

        {grid.total === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center px-12">
            <div className="text-[var(--color-text-muted)] flex items-center gap-2">
              <Trans>
                Press{" "}
                <kbd
                  className="px-2 py-0.5 border border-[var(--color-line-visible)] rounded text-xs"
                  style={{ fontFamily: "var(--font-code)" }}
                >
                  ⌘N
                </kbd>{" "}
                to start a new note
              </Trans>
            </div>
            <button onClick={newNote} className="nd-btn nd-btn-primary no-drag">
              <Plus size={15} strokeWidth={1.8} />
              <Trans>New note</Trans>
            </button>
          </div>
        ) : (
          <NoteGridResults grid={grid} scope="all" />
        )}
      </div>

      <NoteBulkActions selection={grid.selection} />
    </div>
  );
}
