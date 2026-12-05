import { useLayoutEffect, useMemo, useRef } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { NOTE_FILTER_LABEL, UNASSIGNED, type NoteFilter, type NoteState } from "./noteList";
import { type SnippetField } from "./noteSearch";
import { type Folder } from "./ipc";

// A note list's search and filters live in its URL (`?q=&status=&client=&owner=&folder=`),
// so Back from a note returns to the same view, and a search runs inside the
// list it was started from.

export type ListParams = {
  /** As typed: the search field compares against it, so it keeps its spaces. */
  q: string;
  filter: NoteFilter;
};

const STATES = new Set(Object.keys(NOTE_FILTER_LABEL));
const NONE = "none";

export function isListPath(pathname: string): boolean {
  return pathname === "/all-notes" || /^\/folder\/[^/]+$/.test(pathname);
}

function splitList(list: string): { pathname: string; search: string } {
  const i = list.indexOf("?");
  return i === -1 ? { pathname: list, search: "" } : { pathname: list.slice(0, i), search: list.slice(i) };
}

export function parseListParams(search: string | URLSearchParams): ListParams {
  const p = typeof search === "string" ? new URLSearchParams(search) : search;
  const status = p.get("status");
  const client = p.get("client");
  return {
    q: p.get("q") ?? "",
    filter: {
      state: status && STATES.has(status) ? (status as NoteState) : null,
      client: client === NONE ? UNASSIGNED : client || null,
      owner: p.get("owner") || null,
      folder: p.get("folder") === NONE ? UNASSIGNED : null,
    },
  };
}

/** `?…` for these params, or "" when there are none. */
export function listSearch({ q, filter }: ListParams): string {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (filter.state) p.set("status", filter.state);
  if (filter.client) p.set("client", filter.client === UNASSIGNED ? NONE : filter.client);
  if (filter.owner) p.set("owner", filter.owner);
  if (filter.folder === UNASSIGNED) p.set("folder", NONE);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** What a note opened from a list carries in its history entry: that list's
 *  URL, and for a search result, the part of the note the match was shown from. */
export type FromList = { list: string; field?: SnippetField | null };

/** The list a note was opened from, if it was. */
export function listFrom(state: unknown): string | null {
  const list = (state as Partial<FromList> | null)?.list;
  return typeof list === "string" && isListPath(splitList(list).pathname) ? list : null;
}

/** The search a note was opened from, if it was opened from search results. */
export function searchFrom(state: unknown): { q: string; field: SnippetField | null } | null {
  const list = listFrom(state);
  const q = list ? parseListParams(splitList(list).search).q.trim() : "";
  if (!q) return null;
  const field = (state as Partial<FromList>).field;
  return { q, field: field === "notes" || field === "summary" || field === "transcript" ? field : null };
}

/**
 * Where a search for `q` shows its results. On a note list, that list with its
 * filters; on a note opened from a list, the list it came from; anywhere else,
 * All notes.
 */
export function searchTarget(
  at: { pathname: string; search: string; state?: unknown },
  q: string,
): string {
  let list = "/all-notes";
  if (isListPath(at.pathname)) list = at.pathname + at.search;
  else list = listFrom(at.state) ?? list;
  const { pathname, search } = splitList(list);
  return pathname + listSearch({ q, filter: parseListParams(search).filter });
}

/** Where a note's Back goes and what it says: the list the note was opened
 *  from, search and filters included; else the note's folder; else All notes. */
export function backLink(
  state: unknown,
  folders: Pick<Folder, "id" | "name">[],
  folderId: string | null,
): { to: string; label: string } {
  const list = listFrom(state);
  if (list) {
    const { pathname } = splitList(list);
    if (pathname === "/all-notes") return { to: list, label: "All notes" };
    const from = folders.find((f) => pathname === `/folder/${f.id}`);
    if (from) return { to: list, label: from.name };
  }
  const own = folders.find((f) => f.id === folderId);
  return own ? { to: `/folder/${own.id}`, label: own.name } : { to: "/all-notes", label: "All notes" };
}

/** The current list's search and filters, read from and written to its URL. */
export function useNoteListParams() {
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const parsed = useMemo(() => parseListParams(key), [key]);
  return {
    query: parsed.q.trim(),
    filter: parsed.filter,
    setFilter: (filter: NoteFilter) =>
      setParams(listSearch({ q: parsed.q, filter }), { replace: true }),
    clearQuery: () => setParams(listSearch({ q: "", filter: parsed.filter }), { replace: true }),
  };
}

// Where a list's scrolling well was, per list URL, so coming back to the same
// list from a note lands on the card it left from.
const wellScroll = new Map<string, number>();

export function useWellScroll() {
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
