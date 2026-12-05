import { type Note } from "./ipc";
import { htmlToText } from "./noteList";

// Search over the notes already in the store. A note matches when every term
// of the query appears somewhere in it (title, typed notes, summary or
// transcript), case-insensitively. Notes whose title holds every term come
// first; the order within each group is the order the notes came in.

export type SnippetField = "notes" | "summary" | "transcript";

export const SNIPPET_FIELD_LABEL: Record<SnippetField, string> = {
  notes: "Notes",
  summary: "Summary",
  transcript: "Transcript",
};

export type Segment = { text: string; hit: boolean };

export type SearchHit = {
  note: Note;
  /** Where the match is shown from. Null when the title holds every term. */
  snippet: { field: SnippetField; segments: Segment[] } | null;
};

/** The results page for a query; an empty query is the plain note list. */
export function searchPath(query: string): string {
  return query ? `/all-notes?${new URLSearchParams({ q: query })}` : "/all-notes";
}

export function searchTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
}

type Passage = { text: string; lower: string };
type Prepared = {
  title: string;
  fields: { field: SnippetField; passages: Passage[]; lower: string }[];
};

// Keyed on the note object: the store replaces a note on every change, so an
// entry never outlives the text it was built from.
const prepared = new WeakMap<Note, Prepared>();

function passage(text: string): Passage | null {
  const t = text.replace(/\s+/g, " ").trim();
  return t ? { text: t, lower: t.toLowerCase() } : null;
}

// One summary line as it reads, without the Markdown around it.
function plainSummaryLine(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+\.\s+)/, "")
    .replace(/\*\*|__|`/g, "");
}

function prepare(note: Note): Prepared {
  const cached = prepared.get(note);
  if (cached) return cached;
  const field = (name: SnippetField, passages: (Passage | null)[]) => {
    const kept = passages.filter((p): p is Passage => p !== null);
    return { field: name, passages: kept, lower: kept.map((p) => p.lower).join("\n") };
  };
  const result: Prepared = {
    title: note.title.toLowerCase(),
    fields: [
      field("notes", [passage(htmlToText(note.body))]),
      field("summary", note.summary.split("\n").map((l) => passage(plainSummaryLine(l)))),
      field("transcript", note.transcript.split("\n").map(passage)),
    ],
  };
  prepared.set(note, result);
  return result;
}

export function searchNotes(notes: Note[], query: string): SearchHit[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return notes.map((note) => ({ note, snippet: null }));
  const titled: SearchHit[] = [];
  const rest: SearchHit[] = [];
  for (const note of notes) {
    const p = prepare(note);
    const found = (t: string) => p.title.includes(t) || p.fields.some((f) => f.lower.includes(t));
    if (!terms.every(found)) continue;
    if (terms.every((t) => p.title.includes(t))) titled.push({ note, snippet: null });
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
      const count = terms.filter((t) => ps.lower.includes(t)).length;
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
  const first = termPattern(terms).exec(text);
  const hitAt = first?.index ?? 0;
  const hitEnd = hitAt + (first?.[0].length ?? 0);
  let start = Math.max(0, hitAt - CONTEXT_BEFORE);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < hitAt) start = space + 1;
  }
  let end = Math.min(text.length, start + SNIPPET_CHARS);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > hitEnd) end = space;
  }
  const segments = highlightSegments(text.slice(start, end), terms);
  if (start > 0) segments.unshift({ text: "…", hit: false });
  if (end < text.length) segments.push({ text: "…", hit: false });
  return segments;
}

export function highlightSegments(text: string, terms: string[]): Segment[] {
  if (terms.length === 0 || !text) return [{ text, hit: false }];
  const segments: Segment[] = [];
  const re = termPattern(terms);
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) segments.push({ text: text.slice(last, m.index), hit: false });
    segments.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), hit: false });
  return segments;
}

// Longest first, so a term that contains another is marked whole.
function termPattern(terms: string[]): RegExp {
  const alternatives = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(alternatives.join("|"), "giu");
}
