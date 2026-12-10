import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { type Note } from "./ipc";
import { htmlToText } from "./noteList";

// Search over the notes already in the store. A note matches when every term
// of the query appears somewhere in it (title, typed notes, summary or
// transcript), case-insensitively. A term typed without accents matches with
// or without them ("bard" finds "Bård", "bjorn" finds "Bjørn"); a term typed
// with one matches only that ("bård"). Notes whose title holds every term come
// first; the order within each group is the order the notes came in.

/** The parts of a note a match can be shown from, in the note's order. */
export const SNIPPET_FIELDS = ["notes", "summary", "transcript"] as const;
export type SnippetField = (typeof SNIPPET_FIELDS)[number];

export const SNIPPET_FIELD_LABEL: Record<SnippetField, MessageDescriptor> = {
  notes: msg({ message: "Notes", comment: "The text a user typed in a note" }),
  summary: msg`Summary`,
  transcript: msg`Transcript`,
};

export type Segment = { text: string; hit: boolean };

export type SearchHit = {
  note: Note;
  /** Where the match is shown from. Null when the title holds every term. */
  snippet: { field: SnippetField; segments: Segment[] } | null;
};

export function searchTerms(query: string): string[] {
  return [...new Set(query.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean))];
}

// Letters with no accent to strip that are still written without one on an
// English keyboard.
const LETTER_FOLDS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ł: "l" };
const FOLDABLE = /[øæœßđł]/g;

function fold(lower: string): string {
  if (!/[\u0080-\uffff]/.test(lower)) return lower;
  return lower
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(FOLDABLE, (c) => LETTER_FOLDS[c]);
}

const plain = (term: string) => fold(term) === term;

/** Lowercased and accent-folded forms of one piece of text. */
type Forms = { lower: string; folded: string };

function forms(text: string): Forms {
  const lower = text.toLowerCase();
  return { lower, folded: fold(lower) };
}

const contains = (f: Forms, term: string) =>
  (plain(term) ? f.folded : f.lower).includes(term);

/** Whether `text` holds at least one of the terms. */
export function hasAnyTerm(text: string, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const f = forms(text.normalize("NFC"));
  return terms.some((t) => contains(f, t));
}

type Passage = Forms & { text: string };
type Prepared = {
  title: Forms;
  fields: (Forms & { field: SnippetField; passages: Passage[] })[];
};

// Keyed on the note object: the store replaces a note on every change, so an
// entry never outlives the text it was built from.
const prepared = new WeakMap<Note, Prepared>();

function passage(text: string): Passage | null {
  const t = text.normalize("NFC").replace(/\s+/g, " ").trim();
  return t ? { text: t, ...forms(t) } : null;
}

// One summary line as it reads, without the Markdown around it.
function plainSummaryLine(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+\.\s+)/, "")
    .replace(/\*\*|__|`/g, "");
}

/** A Markdown summary as it reads. */
export function readableSummary(summary: string): string {
  return summary.split("\n").map(plainSummaryLine).join("\n");
}

function prepare(note: Note): Prepared {
  const cached = prepared.get(note);
  if (cached) return cached;
  const field = (name: SnippetField, passages: (Passage | null)[]) => {
    const kept = passages.filter((p): p is Passage => p !== null);
    return {
      field: name,
      passages: kept,
      lower: kept.map((p) => p.lower).join("\n"),
      folded: kept.map((p) => p.folded).join("\n"),
    };
  };
  const result: Prepared = {
    title: forms(note.title.normalize("NFC")),
    fields: [
      field("notes", [passage(htmlToText(note.body))]),
      field("summary", note.summary.split("\n").map((l) => passage(plainSummaryLine(l)))),
      field("transcript", note.transcript.split("\n").map(passage)),
    ],
  };
  prepared.set(note, result);
  return result;
}

/** The notes holding every term, from `searchTerms`. */
export function searchNotes(notes: Note[], terms: string[]): SearchHit[] {
  if (terms.length === 0) return notes.map((note) => ({ note, snippet: null }));
  const titled: SearchHit[] = [];
  const rest: SearchHit[] = [];
  for (const note of notes) {
    const p = prepare(note);
    const found = (t: string) => contains(p.title, t) || p.fields.some((f) => contains(f, t));
    if (!terms.every(found)) continue;
    if (terms.every((t) => contains(p.title, t))) titled.push({ note, snippet: null });
    else rest.push({ note, snippet: bestSnippet(p, terms) });
  }
  return [...titled, ...rest];
}

// The passage holding the most distinct terms; on a tie, the earlier field
// (notes, then summary, then transcript) and the earlier passage.
function bestSnippet(p: Prepared, terms: string[]): SearchHit["snippet"] {
  let best: { field: SnippetField; text: string } | null = null;
  let bestCount = 0;
  for (const f of p.fields) {
    for (const ps of f.passages) {
      const count = terms.filter((t) => contains(ps, t)).length;
      if (count > bestCount) {
        best = { field: f.field, text: ps.text };
        bestCount = count;
      }
    }
  }
  return best && { field: best.field, segments: snippetSegments(best.text, terms) };
}

const CONTEXT_BEFORE = 48;
const SNIPPET_CHARS = 240;

// A window of `text` that opens a little before the first hit, cut at word
// breaks, with every term marked.
export function snippetSegments(text: string, terms: string[]): Segment[] {
  const t = text.normalize("NFC");
  const [first] = matchRanges(t, terms);
  const [hitAt, hitEnd] = first ?? [0, 0];
  let start = Math.max(0, hitAt - CONTEXT_BEFORE);
  if (start > 0) {
    const space = t.indexOf(" ", start);
    if (space !== -1 && space < hitAt) start = space + 1;
  }
  let end = Math.min(t.length, start + SNIPPET_CHARS);
  if (end < t.length) {
    const space = t.lastIndexOf(" ", end);
    if (space > hitEnd) end = space;
  }
  const segments = highlightSegments(t.slice(start, end), terms);
  if (start > 0) segments.unshift({ text: "…", hit: false });
  if (end < t.length) segments.push({ text: "…", hit: false });
  return segments;
}

export function highlightSegments(text: string, terms: string[]): Segment[] {
  const t = text.normalize("NFC");
  const segments: Segment[] = [];
  let last = 0;
  for (const [from, to] of matchRanges(t, terms)) {
    if (from > last) segments.push({ text: t.slice(last, from), hit: false });
    segments.push({ text: t.slice(from, to), hit: true });
    last = to;
  }
  if (last < t.length || segments.length === 0) segments.push({ text: t.slice(last), hit: false });
  return segments;
}

// `text` cut into clusters of a character and the marks after it, so each
// cluster normalizes on its own and keeps track of where it came from.
const CLUSTER = /\P{M}\p{M}*|\p{M}+/gsu;

// The lowercased and the folded form of `text`, exactly as `forms` builds them
// from its NFC normalization, with the [from, to) span of `text` each unit of
// a form came from.
function mapped(text: string) {
  const clusters: { nfc: string; at: number; end: number }[] = [];
  for (const m of text.matchAll(CLUSTER)) {
    clusters.push({ nfc: m[0].normalize("NFC"), at: m.index, end: m.index + m[0].length });
  }
  // Lowercased whole, for the context-dependent final sigma; every cluster's
  // share is as long as its own lowercase.
  const lowerAll = clusters.map((c) => c.nfc).join("").toLowerCase();
  const lower = { form: "", from: [] as number[], to: [] as number[] };
  const folded = { form: "", from: [] as number[], to: [] as number[] };
  let at = 0;
  for (const c of clusters) {
    const n = c.nfc.toLowerCase().length;
    const l = lowerAll.slice(at, at + n);
    at += n;
    for (const [m, f] of [[lower, l], [folded, fold(l)]] as const) {
      m.form += f;
      for (let k = 0; k < f.length; k++) {
        m.from.push(c.at);
        m.to.push(c.end);
      }
    }
  }
  return { lower, folded };
}

/** Where the terms occur in `text`, as [from, to) offsets in order, overlaps
 *  merged. Matches exactly where `hasAnyTerm` does. */
export function matchRanges(text: string, terms: string[]): [number, number][] {
  if (terms.length === 0) return [];
  const forms = mapped(text);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    const m = plain(term) ? forms.folded : forms.lower;
    for (let i = m.form.indexOf(term); i !== -1; i = m.form.indexOf(term, i + term.length)) {
      ranges.push([m.from[i], m.to[i + term.length - 1]]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] < prev[1]) prev[1] = Math.max(prev[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}
