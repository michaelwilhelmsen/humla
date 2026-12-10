import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { searchTerms, type SnippetField } from "../lib/noteSearch";
import {
  clearMatches,
  countMatches,
  drawnMatch,
  drawnRoots,
  findHits,
  findMatches,
  paintMatches,
  revealMatch,
  type FindData,
  type FindHit,
  type FindMatch,
} from "../lib/findInNote";

/** How long a note opened from a search keeps its first match in view while
 *  the readers it is in finish loading. */
const FOLLOW_MS = 1500;

/**
 * Find in the note (⌘F). Counts every term of the query in the note's `data`,
 * paints the matches drawn in `scope`, and steps through them with Enter,
 * ⇧Enter, ⌘G and ⇧⌘G. A match that isn't drawn is brought out: `onShowRoot`
 * opens its panel tab, `onRow` its transcript row. Opened from a search, it
 * starts at the first match in the part of the note the result was found in
 * (`startIn`) and leaves focus where it was.
 */
export function FindBar({
  scope,
  data,
  query,
  onQuery,
  startIn,
  focusNonce,
  onClose,
  onShowRoot,
  onRow,
}: {
  scope: HTMLElement | null;
  data: FindData;
  query: string;
  onQuery: (q: string) => void;
  startIn: SnippetField | null;
  /** Bumped by every ⌘F: the field takes focus with its text selected. */
  focusNonce: number;
  onClose: () => void;
  onShowRoot: (root: SnippetField) => void;
  onRow: (row: number | null) => void;
}) {
  const { t } = useLingui();
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hits = useRef<FindHit[]>([]);
  const drawn = useRef<FindMatch[]>([]);
  const shown = useRef(new Set<SnippetField>());
  const current = useRef(0);
  // The current match was asked to be revealed before it was drawn.
  const revealWhenDrawn = useRef(false);
  const follow = useRef<{ root: SnippetField; until: number } | null>(
    startIn ? { root: startIn, until: Date.now() + FOLLOW_MS } : null,
  );
  const [view, setView] = useState({ index: 0, total: 0 });
  const terms = useMemo(() => searchTerms(query), [query]);

  function show(i: number, reveal: boolean) {
    current.current = i;
    const hit = hits.current[i];
    if (reveal && hit) {
      if (!shown.current.has(hit.root)) onShowRoot(hit.root);
      onRow(hit.row);
    }
    const m = hit ? drawnMatch(hit, drawn.current) : null;
    paintMatches(drawn.current, m);
    if (reveal) revealWhenDrawn.current = !m;
    if (m && (reveal || revealWhenDrawn.current)) {
      revealWhenDrawn.current = false;
      revealMatch(m);
    }
    setView({ index: i, total: hits.current.length });
  }

  // `fresh`: the query changed, so start over at the first match. Otherwise the
  // page or the note changed under the matches, and the current one keeps its place.
  function recompute(fresh: boolean) {
    if (!scope) return;
    drawn.current = findMatches(scope, terms);
    shown.current = drawnRoots(scope);
    hits.current = findHits(data, drawn.current, shown.current, terms);
    const f = follow.current;
    if (f && Date.now() > f.until) follow.current = null;
    if (follow.current) {
      const { root } = follow.current;
      const k = hits.current.findIndex((h) => h.root === root);
      if (k >= 0) {
        show(k, true);
      } else if (countMatches(data[root], terms) === 0) {
        follow.current = null;
        show(0, true);
      } else {
        paintMatches(drawn.current, null);
        setView({ index: 0, total: hits.current.length });
      }
    } else if (fresh) {
      show(0, true);
    } else {
      show(Math.min(current.current, Math.max(0, hits.current.length - 1)), false);
    }
  }

  function step(by: 1 | -1) {
    const n = hits.current.length;
    if (n === 0) return;
    follow.current = null;
    show((current.current + by + n) % n, true);
  }

  const onQueryChanged = useEffectEvent(() => recompute(true));
  const onPageChanged = useEffectEvent(() => recompute(false));

  useEffect(() => {
    onQueryChanged();
  }, [terms, scope]);

  useEffect(() => {
    onPageChanged();
  }, [data]);

  useEffect(() => {
    if (!scope) return;
    let frame = 0;
    const observer = new MutationObserver((records) => {
      if (records.every((r) => barRef.current?.contains(r.target))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => onPageChanged());
    });
    observer.observe(scope, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ["hidden", "aria-hidden"],
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearMatches();
    };
  }, [scope]);

  useEffect(() => {
    if (focusNonce === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  // ⌘G steps from anywhere on the note. Esc closes from the bar, or from the
  // page when nothing editable has focus and no one else took the key.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g") {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape" && !e.defaultPrevented) {
      const target = e.target as HTMLElement | null;
      const inBar = !!target && !!barRef.current?.contains(target);
      const editing =
        !!target &&
        (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if (inBar || !editing) {
        e.preventDefault();
        onClose();
      }
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const position = view.index + 1;
  const total = view.total;
  const status = terms.length === 0 ? "" : total === 0 ? t`No matches` : t`${position} of ${total}`;

  return (
    <div
      ref={barRef}
      role="search"
      aria-label={t`Find in note`}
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
        placeholder={t`Find in note`}
        aria-label={t`Find in note`}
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
        title={t`Previous match (⇧⌘G)`}
        aria-label={t`Previous match`}
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <ChevronUp size={15} strokeWidth={1.7} />
      </button>
      <button
        type="button"
        onClick={() => step(1)}
        disabled={view.total === 0}
        title={t`Next match (⌘G)`}
        aria-label={t`Next match`}
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <ChevronDown size={15} strokeWidth={1.7} />
      </button>
      <button
        type="button"
        onClick={onClose}
        title={t`Close (Esc)`}
        aria-label={t`Close find`}
        className="nd-btn-icon nd-btn-icon-sm"
      >
        <X size={15} strokeWidth={1.7} />
      </button>
    </div>
  );
}
