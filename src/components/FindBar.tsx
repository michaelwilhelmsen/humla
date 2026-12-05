import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { searchTerms } from "../lib/noteSearch";
import {
  clearMatches,
  findMatches,
  paintMatches,
  revealMatch,
  type FindMatch,
} from "../lib/findInNote";

/** How long a note opened from a search keeps its first match in view while
 *  the readers it is in finish loading. */
const FOLLOW_MS = 1500;

/**
 * Find in the note (⌘F). Matches every term of the query in the note's find
 * roots, paints them, and steps through them with Enter, ⇧Enter, ⌘G and ⇧⌘G.
 * Opened from a search, it starts at the first match in the part of the note
 * the result was found in (`startIn`) and leaves focus where it was.
 */
export function FindBar({
  scope,
  query,
  onQuery,
  startIn,
  focusNonce,
  onClose,
}: {
  scope: RefObject<HTMLElement | null>;
  query: string;
  onQuery: (q: string) => void;
  startIn: string | null;
  /** Bumped by every ⌘F: the field takes focus with its text selected. */
  focusNonce: number;
  onClose: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useRef<FindMatch[]>([]);
  const current = useRef(0);
  const follow = useRef<{ root: string | null; until: number } | null>(
    startIn ? { root: startIn, until: Date.now() + FOLLOW_MS } : null,
  );
  const [view, setView] = useState({ index: 0, total: 0 });
  const terms = useMemo(() => searchTerms(query), [query]);
  const termsRef = useRef(terms);
  termsRef.current = terms;

  function show(i: number, reveal: boolean) {
    current.current = i;
    paintMatches(matches.current, i);
    const m = matches.current[i];
    if (reveal && m) revealMatch(m);
    setView({ index: i, total: matches.current.length });
  }

  // `fresh`: the query changed, so start over at the first match. Otherwise the
  // page changed under the matches, and the current one keeps its place.
  function recompute(fresh: boolean) {
    const el = scope.current;
    if (!el) return;
    matches.current = findMatches(el, termsRef.current);
    const f = follow.current;
    if (f && Date.now() > f.until) follow.current = null;
    if (follow.current) {
      const k = matches.current.findIndex((m) => m.root === follow.current?.root);
      show(Math.max(0, k), true);
    } else if (fresh) {
      show(0, true);
    } else {
      show(Math.min(current.current, Math.max(0, matches.current.length - 1)), false);
    }
  }

  function step(by: 1 | -1) {
    const n = matches.current.length;
    if (n === 0) return;
    follow.current = null;
    show((current.current + by + n) % n, true);
  }

  useEffect(() => {
    recompute(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terms]);

  useEffect(() => {
    const el = scope.current;
    if (!el) return;
    let frame = 0;
    const observer = new MutationObserver((records) => {
      if (records.every((r) => barRef.current?.contains(r.target))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => recompute(false));
    });
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearMatches();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    if (focusNonce === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  // ⌘G steps from anywhere on the note. Esc closes from the bar, or from the
  // page when nothing editable has focus and no one else took the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape" && !e.defaultPrevented) {
        const t = e.target as HTMLElement | null;
        const inBar = !!t && !!barRef.current?.contains(t);
        const editing =
          !!t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA");
        if (inBar || !editing) {
          e.preventDefault();
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);

  const status =
    terms.length === 0 ? "" : view.total === 0 ? "No matches" : `${view.index + 1} of ${view.total}`;

  return (
    <div
      ref={barRef}
      role="search"
      aria-label="Find in note"
      className="no-drag flex items-center gap-1 pl-3 pr-1 py-1 rounded-full bg-[var(--color-surface-raised)] border border-[var(--color-line-visible)]"
    >
      <Search size={14} strokeWidth={1.6} className="shrink-0 text-[var(--color-text-muted)]" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => {
          follow.current = null;
          onQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
        placeholder="Find in note"
        aria-label="Find in note"
        spellCheck={false}
        className="nd-bare w-40 bg-transparent text-[13px] text-[var(--color-text)] outline-none"
      />
      <span
        aria-live="polite"
        className="text-[12px] text-[var(--color-text-muted)] tabular-nums whitespace-nowrap px-1"
      >
        {status}
      </span>
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={view.total === 0}
        title="Previous match (⇧⌘G)"
        aria-label="Previous match"
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <ChevronUp size={15} strokeWidth={1.7} />
      </button>
      <button
        type="button"
        onClick={() => step(1)}
        disabled={view.total === 0}
        title="Next match (⌘G)"
        aria-label="Next match"
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <ChevronDown size={15} strokeWidth={1.7} />
      </button>
      <button
        type="button"
        onClick={onClose}
        title="Close (Esc)"
        aria-label="Close find"
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <X size={15} strokeWidth={1.7} />
      </button>
    </div>
  );
}
