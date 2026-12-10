import { useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Folder as FolderIcon } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { useNotesStore } from "../lib/store";
import { listSearch } from "../lib/noteListParams";
import { NoteBulkActions } from "../components/NoteSelection";
import {
  NoteGridCount,
  NoteGridFilters,
  NoteGridResults,
  useNoteGrid,
} from "../components/NoteGrid";

export function Folder() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);

  const folder = useMemo(() => folders.find((f) => f.id === id), [folders, id]);
  const folderNotes = useMemo(() => notes.filter((n) => n.folder_id === id), [notes, id]);
  const grid = useNoteGrid(folderNotes);

  if (!folder) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3">
        <div className="text-[var(--color-text-muted)]">
          <Trans>Folder not found</Trans>
        </div>
        <button onClick={() => navigate("/")} className="nd-btn no-drag">
          <Trans>Go home</Trans>
        </button>
      </div>
    );
  }

  const empty = grid.total === 0 && !grid.query;
  const searchAll = () =>
    navigate(`/all-notes${listSearch({ q: grid.query, filter: grid.filter })}`);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* One scrolling well, matching All notes: the grid runs under a
          translucent title bar. New note + theme toggle live in the TopBar. */}
      <div ref={grid.well.ref} onScroll={grid.well.onScroll} className="flex-1 overflow-y-auto nd-well">
        <div className="nd-well-bar">
          <div className="max-w-[1180px] mx-auto w-full px-8 pt-14 pb-3">
            <div className="flex items-center gap-3 px-1">
              <span className="shrink-0 grid place-items-center w-8 h-8 rounded-[9px] bg-[var(--color-surface-raised)] border border-[var(--color-line-visible)] text-[var(--color-text-muted)]">
                <FolderIcon size={16} strokeWidth={1.7} />
              </span>
              <h1 className="nd-heading truncate">{folder.name}</h1>
              <NoteGridCount grid={grid} />
            </div>
            {/* No unfiled toggle: every note here is filed, in this folder. */}
            {!empty && <NoteGridFilters grid={grid} showUnfiled={false} onSearchAll={searchAll} />}
          </div>
        </div>

        {empty ? (
          <div className="max-w-[1180px] mx-auto w-full px-8 pt-16 text-center text-sm text-[var(--color-text-muted)]">
            <Trans>No notes in this folder yet.</Trans>
          </div>
        ) : (
          <NoteGridResults grid={grid} scope="folder" onSearchAll={searchAll} />
        )}
      </div>

      <NoteBulkActions selection={grid.selection} />
    </div>
  );
}
