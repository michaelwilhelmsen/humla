import { create } from "zustand";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { type Note } from "./ipc";
import { intlLocale } from "./locale";

/** How the note grids are ordered: one choice for All notes and every folder,
 *  device-local like the panel's width. A search keeps it, behind the notes
 *  whose title holds every term. */
export type NoteSort = "newest" | "oldest" | "edited" | "title";

export const NOTE_SORTS: NoteSort[] = ["newest", "oldest", "edited", "title"];

export const NOTE_SORT_LABEL: Record<NoteSort, MessageDescriptor> = {
  newest: msg`Newest first`,
  oldest: msg`Oldest first`,
  edited: msg`Recently edited`,
  title: msg({ message: "Title", comment: "Sort order: by note title" }),
};

const KEY = "humla.noteSort";

export function resolveStoredSort(raw: string | null): NoteSort {
  return NOTE_SORTS.includes(raw as NoteSort) ? (raw as NoteSort) : "newest";
}

/** A sorted copy. Untitled notes go last in title order; ties fall back to newest first. */
export function sortNotes(notes: Note[], sort: NoteSort): Note[] {
  const newest = (a: Note, b: Note) => b.created_at - a.created_at;
  const out = [...notes];
  switch (sort) {
    case "oldest":
      return out.sort((a, b) => a.created_at - b.created_at);
    case "edited":
      return out.sort((a, b) => b.updated_at - a.updated_at || newest(a, b));
    case "title": {
      const collator = new Intl.Collator(intlLocale(), { sensitivity: "base", numeric: true });
      return out.sort((a, b) => {
        const ta = a.title.trim();
        const tb = b.title.trim();
        if (!ta || !tb) return ta ? -1 : tb ? 1 : newest(a, b);
        return collator.compare(ta, tb) || newest(a, b);
      });
    }
    default:
      return out.sort(newest);
  }
}

type NoteSortState = {
  sort: NoteSort;
  setSort: (sort: NoteSort) => void;
};

export const useNoteSortStore = create<NoteSortState>((set) => ({
  sort: resolveStoredSort(localStorage.getItem(KEY)),
  setSort: (sort) => {
    set({ sort });
    localStorage.setItem(KEY, sort);
  },
}));
