import { useEffect, useRef, useState } from "react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc } from "../lib/ipc";
import { useNotesStore, useRecordingStore } from "../lib/store";
import { failure } from "../lib/commandError";
import { type SelectIntent } from "./NoteCard";
import { BulkActionBar } from "./BulkActionBar";
import { Modal } from "../pages/settings/components/Modal";

// Multi-select in a note grid (issue #19), shared by All notes and a folder.

/**
 * The selected notes of a grid whose cards are shown in `orderedIds` order.
 * Shift extends from the last toggled card. A note that leaves the grid (a
 * search or filter hid it, or it was moved out) leaves the selection, so a
 * bulk action never reaches a card that isn't on screen.
 */
export function useNoteSelection(orderedIds: string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);

  useEffect(() => {
    const visible = new Set(orderedIds);
    setSelected((prev) =>
      [...prev].every((id) => visible.has(id))
        ? prev
        : new Set([...prev].filter((id) => visible.has(id))),
    );
    if (anchorRef.current && !visible.has(anchorRef.current)) anchorRef.current = null;
  }, [orderedIds]);

  function clear() {
    setSelected(new Set());
    anchorRef.current = null;
  }

  function select(id: string, e: SelectIntent) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && anchorRef.current) {
        const a = orderedIds.indexOf(anchorRef.current);
        const b = orderedIds.indexOf(id);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          for (let i = lo; i <= hi; i++) next.add(orderedIds[i]);
          return next; // anchor unchanged — repeated shift-clicks pivot on it
        }
      }
      // Cmd/Ctrl toggle (or Shift with no anchor yet).
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchorRef.current = id;
      return next;
    });
  }

  function drop(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  // Esc clears the selection. Bubble phase (default) so the delete-confirm
  // Modal's capture-phase handler preempts it — pressing Esc with the modal
  // open closes the modal first and leaves the selection intact.
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size]);

  return { selected, select, drop, clear };
}

export type NoteSelection = ReturnType<typeof useNoteSelection>;

/** The action bar for a selection, with its delete confirmation. */
export function NoteBulkActions({ selection }: { selection: NoteSelection }) {
  const { t } = useLingui();
  const { selected, drop, clear } = selection;
  const folders = useNotesStore((s) => s.folders);
  const upsert = useNotesStore((s) => s.upsertLocal);
  const removeLocal = useNotesStore((s) => s.removeLocal);
  const pushError = useRecordingStore((s) => s.pushError);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const noteById = (id: string) => useNotesStore.getState().notes.find((n) => n.id === id);
  const titleFor = (id: string) => noteById(id)?.title.trim() || t`Untitled`;

  // Each selected note in turn, through the single-note command so each fires
  // its own sync hook (`note_deleted`'s tombstone, `note_upserted`). A note is
  // dropped from the selection once done; the first failure stops and is
  // reported, never skipped.
  async function eachSelected(
    describe: (title: string, error: string) => string,
    act: (id: string) => Promise<void>,
  ) {
    setBusy(true);
    try {
      for (const id of [...selected]) {
        try {
          await act(id);
          drop(id);
        } catch (e) {
          const { message, settings } = failure(e);
          pushError({ noteId: id, message: describe(titleFor(id), message), settings });
          return;
        }
      }
      clear();
    } finally {
      setBusy(false);
    }
  }

  const doDelete = () =>
    eachSelected((title, error) => t`Couldn't delete "${title}": ${error}`, async (id) => {
      await ipc.deleteNote(id);
      removeLocal(id);
    }).finally(() => setConfirmDelete(false));

  // `folderId` null is "no folder".
  const doMove = (folderId: string | null) =>
    eachSelected((title, error) => t`Couldn't move "${title}": ${error}`, async (id) => {
      await ipc.moveNote(id, folderId);
      const note = noteById(id);
      if (note) upsert({ ...note, folder_id: folderId });
    });

  return (
    <>
      {/* Bar appears at the first selection: with an explicit checkbox affordance,
          a single pick with no visible action would read as a dead end. */}
      {selected.size >= 1 && (
        <BulkActionBar
          count={selected.size}
          folders={folders}
          busy={busy}
          onDelete={() => setConfirmDelete(true)}
          onMove={doMove}
          onCancel={clear}
        />
      )}

      <Modal
        open={confirmDelete}
        onClose={() => {
          if (!busy) setConfirmDelete(false);
        }}
        title={t`Delete notes`}
      >
        <p className="text-[14px] text-[var(--color-text)]">
          {t`${plural(selected.size, {
            one: "Move # note to Trash? You can restore it later.",
            other: "Move # notes to Trash? You can restore them later.",
          })}`}
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button className="nd-btn" onClick={() => setConfirmDelete(false)} disabled={busy}>
            <Trans>Cancel</Trans>
          </button>
          <button
            className="nd-btn"
            style={{ color: "var(--color-danger)" }}
            onClick={doDelete}
            disabled={busy}
          >
            <Trans>Delete</Trans>
          </button>
        </div>
      </Modal>
    </>
  );
}
