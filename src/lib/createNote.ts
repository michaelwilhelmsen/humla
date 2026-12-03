import { ipc, type Note } from "./ipc";
import { useNotesStore } from "./store";

export async function createNoteForRoute(pathname: string): Promise<Note> {
  const match = pathname.match(/^\/folder\/([^/]+)/)?.[1] ?? null;
  const folderId =
    match && useNotesStore.getState().folders.some((f) => f.id === match) ? match : null;
  const note = await ipc.createNote(folderId);
  useNotesStore.getState().upsertLocal(note);
  return note;
}
