import { matchRanges } from "./noteSearch";

// Find in a note: the matches of a query in the parts of the page marked
// `data-find-root` (the typed notes, the summary, the transcript), under the
// same matching rules as search. They are painted with the CSS Custom
// Highlight API, so the editor and readers they sit in are never touched.

export type FindMatch = {
  range: Range;
  /** The `data-find-root` the match is in: "notes", "summary" or "transcript". */
  root: string;
};

export const FIND_ROOT = "data-find-root";
/** Marks UI inside a root that isn't the note's content (a timestamp, a divider). */
export const FIND_SKIP = "data-find-skip";

const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE",
  "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P",
  "PRE", "SECTION", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL",
]);
const IGNORED_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "NOSCRIPT"]);

function ignored(el: Element): boolean {
  return (
    IGNORED_TAGS.has(el.tagName) ||
    el.hasAttribute(FIND_SKIP) ||
    el.hasAttribute("hidden") ||
    el.getAttribute("aria-hidden") === "true" ||
    el.classList.contains("sr-only")
  );
}

function blockOf(node: Node, root: Element): Node {
  for (let el = node.parentElement; el && el !== root; el = el.parentElement) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
  }
  return root;
}

// The text of `root` as one string, with a line break between blocks so a
// term never matches across two paragraphs, and where each text node starts.
function flatten(root: Element) {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  let lastBlock: Node | null = null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeType === Node.ELEMENT_NODE
        ? ignored(n as Element)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (!t.data) continue;
    const block = blockOf(t, root);
    if (lastBlock && block !== lastBlock) text += "\n";
    lastBlock = block;
    nodes.push(t);
    starts.push(text.length);
    text += t.data;
  }
  return { text, nodes, starts };
}

// The node holding offset `at`: the last one that starts at or before it.
function nodeAt(starts: number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Every match of the terms in `scope`'s find roots, in document order. */
export function findMatches(scope: Element, terms: string[]): FindMatch[] {
  if (terms.length === 0) return [];
  const out: FindMatch[] = [];
  for (const root of scope.querySelectorAll(`[${FIND_ROOT}]`)) {
    const name = root.getAttribute(FIND_ROOT) ?? "";
    const { text, nodes, starts } = flatten(root);
    for (const [from, to] of matchRanges(text, terms)) {
      const a = nodeAt(starts, from);
      const b = nodeAt(starts, to - 1);
      const range = root.ownerDocument.createRange();
      range.setStart(nodes[a], from - starts[a]);
      range.setEnd(nodes[b], to - starts[b]);
      out.push({ range, root: name });
    }
  }
  return out;
}

const ALL = "humla-find";
const CURRENT = "humla-find-current";

type HighlightCtor = new (...ranges: Range[]) => { priority: number };
type Registry = { set(name: string, h: unknown): void; delete(name: string): void };

function registry(): { reg: Registry; Highlight: HighlightCtor } | null {
  const reg = (globalThis.CSS as unknown as { highlights?: Registry } | undefined)?.highlights;
  const Highlight = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  return reg && Highlight ? { reg, Highlight } : null;
}

/** Paint the matches, the current one on top. Where the API is missing, nothing is painted. */
export function paintMatches(matches: FindMatch[], current: number): void {
  const api = registry();
  if (!api) return;
  api.reg.set(ALL, new api.Highlight(...matches.map((m) => m.range)));
  const cur = matches[current];
  if (cur) {
    const h = new api.Highlight(cur.range);
    h.priority = 1;
    api.reg.set(CURRENT, h);
  } else {
    api.reg.delete(CURRENT);
  }
}

export function clearMatches(): void {
  const api = registry();
  api?.reg.delete(ALL);
  api?.reg.delete(CURRENT);
}

function scrollerOf(el: Element | null): HTMLElement | null {
  for (let e = el?.parentElement ?? null; e; e = e.parentElement) {
    const y = getComputedStyle(e).overflowY;
    if ((y === "auto" || y === "scroll") && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
}

/** Bring the match to the middle of the box that scrolls it, unless it is in
 *  view already. Only that box moves: `scrollIntoView` would also scroll the
 *  app's clipped layout boxes. */
export function revealMatch(match: FindMatch): void {
  const box = scrollerOf(match.range.startContainer.parentElement);
  if (!box || typeof match.range.getBoundingClientRect !== "function") return;
  const r = match.range.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const margin = 24;
  if (r.top >= b.top + margin && r.bottom <= b.bottom - margin) return;
  box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}

const FIND_EVENT = "humla:find-in-note";

/** ⌘F on a note: the note page opens its find bar. */
export function requestFind(): void {
  window.dispatchEvent(new Event(FIND_EVENT));
}

export function onFindRequest(listener: () => void): () => void {
  window.addEventListener(FIND_EVENT, listener);
  return () => window.removeEventListener(FIND_EVENT, listener);
}
