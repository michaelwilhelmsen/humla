import { describe, it, expect } from "vitest";
import type { Note } from "./ipc";
import { hasAnyTerm, highlightSegments, matchRanges, searchNotes, searchTerms, snippetSegments } from "./noteSearch";

function note(id: string, fields: Partial<Note> = {}): Note {
  return {
    id,
    title: "",
    body: "",
    transcript: "",
    summary: "",
    audio_path: null,
    summary_preset: "meeting",
    folder_id: null,
    language: "en",
    summary_provider: "",
    expected_speakers: null,
    detected_language: null,
    created_at: 0,
    updated_at: 0,
    owner: "",
    workspace_id: "",
    private: false,
    shared_with: [],
    ...fields,
  };
}

const ids = (hits: { note: Note }[]) => hits.map((h) => h.note.id);
const plain = (segments: { text: string }[]) => segments.map((s) => s.text).join("");
const marked = (segments: { text: string; hit: boolean }[]) =>
  segments.filter((s) => s.hit).map((s) => s.text);

describe("searchTerms", () => {
  it("splits on whitespace, lowercases and drops repeats", () => {
    expect(searchTerms("  Acme  budget acme ")).toEqual(["acme", "budget"]);
    expect(searchTerms("   ")).toEqual([]);
  });
});

describe("searchNotes", () => {
  it("matches the text of the typed notes, never their markup", () => {
    const n = note("a", { body: "<p><strong>Ship</strong> it</p><ul><li>later</li></ul>" });
    expect(ids(searchNotes([n], searchTerms("strong")))).toEqual([]);
    expect(ids(searchNotes([n], searchTerms("li")))).toEqual([]);
    expect(ids(searchNotes([n], searchTerms("ship")))).toEqual(["a"]);
  });

  it("searches the summary, without its Markdown", () => {
    const n = note("a", { summary: "## Decisions\n- **Budget** approved for Q3" });
    expect(ids(searchNotes([n], searchTerms("budget approved")))).toEqual(["a"]);
    expect(ids(searchNotes([n], searchTerms("**")))).toEqual([]);
  });

  it("finds a speaker's name in the transcript", () => {
    const n = note("a", { transcript: "Hege: We should start.\nYou: Agreed." });
    expect(ids(searchNotes([n], searchTerms("hege")))).toEqual(["a"]);
  });

  it("needs every term, but each may come from a different place", () => {
    const both = note("a", { title: "Acme kickoff", transcript: "Speaker 1: the budget is tight" });
    const one = note("b", { title: "Acme retro" });
    expect(ids(searchNotes([both, one], searchTerms("acme budget")))).toEqual(["a"]);
  });

  it("puts notes whose title holds every term first, keeping the order within each group", () => {
    const notes = [
      note("body1", { body: "<p>acme call</p>" }),
      note("title1", { title: "Acme weekly" }),
      note("body2", { transcript: "You: acme again" }),
      note("title2", { title: "ACME pricing" }),
    ];
    expect(ids(searchNotes(notes, searchTerms("acme")))).toEqual(["title1", "title2", "body1", "body2"]);
  });

  it("shows a title hit without a snippet, and any other hit with one from where it was found", () => {
    const [byTitle, byTranscript] = searchNotes(
      [note("t", { title: "Acme" }), note("x", { transcript: "Hege: Acme said yes" })],
      searchTerms("acme"),
    );
    expect(byTitle.snippet).toBeNull();
    expect(byTranscript.snippet?.field).toBe("transcript");
    expect(plain(byTranscript.snippet!.segments)).toBe("Hege: Acme said yes");
    expect(marked(byTranscript.snippet!.segments)).toEqual(["Acme"]);
  });

  it("takes the snippet from the passage holding the most terms", () => {
    const n = note("a", {
      body: "<p>budget only</p>",
      transcript: "You: nothing\nHege: the acme budget is fine",
    });
    const [hit] = searchNotes([n], searchTerms("acme budget"));
    expect(hit.snippet?.field).toBe("transcript");
    expect(plain(hit.snippet!.segments)).toBe("Hege: the acme budget is fine");
  });

  it("ignores accents the query leaves out, and keeps the ones it types", () => {
    const notes = [
      note("aa", { transcript: "Bård: ja" }),
      note("a", { transcript: "Bard: nei" }),
      note("o", { title: "Møte med Bjørn" }),
      note("e", { summary: "Café on Friday" }),
    ];
    expect(ids(searchNotes(notes, searchTerms("bard")))).toEqual(["aa", "a"]);
    expect(ids(searchNotes(notes, searchTerms("bård")))).toEqual(["aa"]);
    expect(ids(searchNotes(notes, searchTerms("mote bjorn")))).toEqual(["o"]);
    expect(ids(searchNotes(notes, searchTerms("CAFE")))).toEqual(["e"]);
  });

  it("matches text whatever Unicode form it was stored in", () => {
    const decomposed = note("d", { title: "Mo\u0308te" });
    expect(ids(searchNotes([decomposed], searchTerms("möte")))).toEqual(["d"]);
    expect(ids(searchNotes([decomposed], searchTerms("mote")))).toEqual(["d"]);
  });

  it("returns every note, unmarked, for an empty query", () => {
    const hits = searchNotes([note("a"), note("b")], searchTerms("  "));
    expect(ids(hits)).toEqual(["a", "b"]);
    expect(hits.every((h) => h.snippet === null)).toBe(true);
  });
});

describe("snippetSegments", () => {
  it("opens shortly before a late hit, at a word break, and says it was cut", () => {
    const text = `${"lorem ipsum ".repeat(30)}the acme deal closed ${"dolor sit ".repeat(40)}`.trim();
    const segments = snippetSegments(text, ["acme"]);
    const shown = plain(segments);
    expect(shown.startsWith("…")).toBe(true);
    expect(shown.endsWith("…")).toBe(true);
    expect(shown).toContain("the acme deal closed");
    expect(shown.indexOf("acme")).toBeLessThan(60);
    expect(shown.slice(1, 2)).not.toBe(" ");
  });

  it("leaves a short passage whole", () => {
    expect(plain(snippetSegments("Acme said yes", ["yes"]))).toBe("Acme said yes");
  });
});

describe("highlightSegments", () => {
  it("marks every occurrence of every term, whatever its case", () => {
    expect(highlightSegments("Acme met acme's Budget team", ["acme", "budget"])).toEqual([
      { text: "Acme", hit: true },
      { text: " met ", hit: false },
      { text: "acme", hit: true },
      { text: "'s ", hit: false },
      { text: "Budget", hit: true },
      { text: " team", hit: false },
    ]);
  });

  it("marks the longer of two overlapping terms whole", () => {
    expect(marked(highlightSegments("the budgets", ["budget", "budgets"]))).toEqual(["budgets"]);
  });

  it("marks the accented word an unaccented term found", () => {
    expect(marked(highlightSegments("Møte med Bård og Kjæran", ["mote", "bard", "kjaer"]))).toEqual([
      "Møte",
      "Bård",
      "Kjær",
    ]);
  });

  it("treats regex characters in a term as text", () => {
    expect(marked(highlightSegments("costs (Q3) rose", ["(q3)"]))).toEqual(["(Q3)"]);
  });
});

describe("matchRanges", () => {
  // Each pair: text and query that search matches, and the text find must mark.
  const cases: [string, string, string, string][] = [
    ["decomposed letters", "Møte med Ba\u030Ard", "bård", "Ba\u030Ard"],
    ["a decomposed letter found unaccented", "Ba\u030Ard", "bard", "Ba\u030Ard"],
    ["a final sigma", "ΣΤΗΝ ΟΔΟΣ ΤΟΥ", "οδος", "ΟΔΟΣ"],
    ["a capital dotted I", "İstanbul trip", "istanbul", "İstanbul"],
  ];
  it.each(cases)("marks what search matches: %s", (_name, text, query, mark) => {
    const terms = searchTerms(query);
    expect(hasAnyTerm(text, terms)).toBe(true);
    const ranges = matchRanges(text, terms);
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual([mark]);
  });

  it("finds a query typed in capitals with a final sigma", () => {
    expect(matchRanges("οδος", searchTerms("ΟΔΟΣ"))).toEqual([[0, 4]]);
  });
});
