import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ipc, type Note } from "./ipc";
import { useNotesStore, useRecordingStore } from "./store";
import { type SelectIntent } from "../components/NoteCard";

export function useNoteSelection(notes: Note[], orderedIds: string[]) {
  const folders = useNotesStore((s) => s.folders);
  const upsert = useNotesStore((s) => s.upsertLocal);
  const removeLocal = useNotesStore((s) => s.removeLocal);
  const pushError = useRecordingStore((s) => s.pushError);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    anchorRef.current = null;
  }, []);

  function onSelectRow(id: string, e: SelectIntent) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && anchorRef.current) {
        const a = orderedIds.indexOf(anchorRef.current);
        const b = orderedIds.indexOf(id);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          for (let i = lo; i <= hi; i++) next.add(orderedIds[i]);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchorRef.current = id;
      return next;
    });
  }

  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size, clearSelection]);

  const selectedNotes = useMemo(
    () => notes.filter((n) => selected.has(n.id)),
    [notes, selected],
  );

  function titleFor(id: string) {
    return notes.find((n) => n.id === id)?.title.trim() || "Untitled";
  }

  async function doDelete() {
    setBusy(true);
    const ids = [...selected];
    try {
      for (const id of ids) {
        try {
          await ipc.deleteNote(id);
          removeLocal(id);
          setSelected((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        } catch (e) {
          pushError({ noteId: id, message: `Couldn't delete "${titleFor(id)}": ${String(e)}` });
          return;
        }
      }
      clearSelection();
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  async function doMove(folderId: string | null) {
    setBusy(true);
    const ids = [...selected];
    try {
      for (const id of ids) {
        try {
          await ipc.moveNote(id, folderId);
          const note = notes.find((n) => n.id === id);
          if (note) upsert({ ...note, folder_id: folderId });
          setSelected((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        } catch (e) {
          pushError({ noteId: id, message: `Couldn't move "${titleFor(id)}": ${String(e)}` });
          return;
        }
      }
      clearSelection();
    } finally {
      setBusy(false);
    }
  }

  return {
    folders,
    selected,
    selectedNotes,
    busy,
    confirmDelete,
    setConfirmDelete,
    exportOpen,
    setExportOpen,
    clearSelection,
    onSelectRow,
    doDelete,
    doMove,
  };
}
