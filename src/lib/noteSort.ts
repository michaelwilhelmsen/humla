import { useSyncExternalStore } from "react";
import { type Note } from "./ipc";

/** How the note grids are ordered: one choice for All notes and every folder,
 *  device-local like the panel's width. A search keeps it, behind the notes
 *  whose title holds every term. */
export type NoteSort = "newest" | "oldest" | "edited" | "title";

export const NOTE_SORTS: NoteSort[] = ["newest", "oldest", "edited", "title"];

export const NOTE_SORT_LABEL: Record<NoteSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  edited: "Recently edited",
  title: "Title",
};

const KEY = "humla.noteSort";

export function resolveStoredSort(raw: string | null): NoteSort {
  return NOTE_SORTS.includes(raw as NoteSort) ? (raw as NoteSort) : "newest";
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** A sorted copy. Untitled notes go last in title order; ties fall back to newest first. */
export function sortNotes(notes: Note[], sort: NoteSort): Note[] {
  const newest = (a: Note, b: Note) => b.created_at - a.created_at;
  const out = [...notes];
  switch (sort) {
    case "oldest":
      return out.sort((a, b) => a.created_at - b.created_at);
    case "edited":
      return out.sort((a, b) => b.updated_at - a.updated_at || newest(a, b));
    case "title":
      return out.sort((a, b) => {
        const ta = a.title.trim();
        const tb = b.title.trim();
        if (!ta || !tb) return ta ? -1 : tb ? 1 : newest(a, b);
        return collator.compare(ta, tb) || newest(a, b);
      });
    default:
      return out.sort(newest);
  }
}

function read(): NoteSort {
  try {
    return resolveStoredSort(localStorage.getItem(KEY));
  } catch {
    return "newest";
  }
}

let current: NoteSort | null = null;
const listeners = new Set<() => void>();

function get(): NoteSort {
  current ??= read();
  return current;
}

export function setNoteSort(sort: NoteSort): void {
  current = sort;
  try {
    localStorage.setItem(KEY, sort);
  } catch {
    /* storage unavailable: the choice lasts this session only */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNoteSort(): NoteSort {
  return useSyncExternalStore(subscribe, get);
}
