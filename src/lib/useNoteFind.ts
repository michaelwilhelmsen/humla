import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import { useLocation } from "react-router-dom";
import { defaultRangeExtractor, type Range as VirtualRange } from "@tanstack/react-virtual";
import type { Note } from "./ipc";
import { onFindRequest } from "./findInNote";
import { htmlToText } from "./noteList";
import { hasAnyTerm, searchTerms, type SnippetField } from "./noteSearch";
import { searchFrom } from "./noteListParams";

const NO_TERMS: string[] = [];

// History entries whose note already opened its search's find bar, so Back to
// one shows the note as it was left. Only recent entries can be gone back to.
const SHOWN_LIMIT = 50;
const searchesShown: string[] = [];

function markShown(key: string): boolean {
  if (searchesShown.includes(key)) return false;
  searchesShown.push(key);
  if (searchesShown.length > SHOWN_LIMIT) searchesShown.shift();
  return true;
}

function inBody(note: Note, terms: string[]): boolean {
  return [htmlToText(note.body), note.summary, note.transcript].some((t) => hasAnyTerm(t, terms));
}

/**
 * Find in the note (⌘F). The bar belongs to the history entry it was opened
 * on, so another note never shows it; the query outlives it, so ⌘F reopens on
 * the last one. A note opened from search results opens the bar on the search,
 * at its first match in `startIn`, unless the search only matched the title.
 */
export function useNoteFind(note: Note | null, onSearchField: (field: SnippetField) => void) {
  const location = useLocation();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [startIn, setStartIn] = useState<SnippetField | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const [row, setRow] = useState<number | null>(null);
  const open = openFor === location.key;
  const close = useCallback(() => setOpenFor(null), []);
  const terms = useMemo(() => (open && query.trim() ? searchTerms(query) : NO_TERMS), [open, query]);

  useEffect(
    () =>
      onFindRequest(() => {
        setOpenFor(location.key);
        setStartIn(null);
        setFocusNonce((n) => n + 1);
      }),
    [location.key],
  );

  const from = searchFrom(location.state);
  const loaded = note !== null;
  useEffect(() => {
    if (!from || !note) return;
    if (!markShown(location.key)) return;
    if (!inBody(note, searchTerms(from.q))) return;
    setQuery(from.q);
    setStartIn(from.field);
    setFocusNonce(0);
    setOpenFor(location.key);
    if (from.field) onSearchField(from.field);
    // Runs once the note has loaded; later edits to it don't reopen the bar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, from?.q, from?.field, loaded]);

  return { open, query, setQuery, startIn, focusNonce, close, terms, row: open ? row : null, setRow };
}

/** The transcript row the find bar's current match is in, provided by the note. */
export const FindRowContext = createContext<number | null>(null);

/**
 * For a virtualized transcript reader: keeps the current match's row drawn and
 * brings it into view with `scrollTo` whenever the match moves to another row.
 * Returns the reader's range extractor.
 */
export function useFindRow(scrollTo: (row: number) => void) {
  const row = useContext(FindRowContext);
  const onRow = useEffectEvent(scrollTo);
  useEffect(() => {
    if (row !== null) onRow(row);
  }, [row]);
  return useMemo(
    () => (range: VirtualRange) => {
      const base = defaultRangeExtractor(range);
      return row === null || row >= range.count || base.includes(row) ? base : [...base, row].sort((a, b) => a - b);
    },
    [row],
  );
}
