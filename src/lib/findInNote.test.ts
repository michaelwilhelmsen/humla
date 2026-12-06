import { afterEach, describe, expect, it } from "vitest";
import { clearMatches, drawnMatch, drawnRoots, findHits, findMatches, paintMatches } from "./findInNote";
import { searchTerms } from "./noteSearch";
import { fakeHighlights } from "../test/highlights";

function page(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

const found = (el: HTMLElement, query: string) =>
  findMatches(el, searchTerms(query)).map((m) => `${m.root}:${m.range.toString()}`);

afterEach(() => {
  document.body.innerHTML = "";
});

describe("findMatches", () => {
  it("finds every term in each root, in page order, named by its root", () => {
    const el = page(
      `<div data-find-root="notes"><p>Acme wants a demo</p></div>` +
        `<div data-find-root="transcript"><div>Hege: acme again, and a Demo</div></div>`,
    );
    expect(found(el, "acme demo")).toEqual([
      "notes:Acme",
      "notes:demo",
      "transcript:acme",
      "transcript:Demo",
    ]);
  });

  it("looks only inside find roots", () => {
    const el = page(`<button>Acme</button><div data-find-root="summary"><p>Acme</p></div>`);
    expect(found(el, "acme")).toEqual(["summary:Acme"]);
  });

  it("leaves out a root in a hidden part of the page, and doesn't count it as drawn", () => {
    const el = page(
      `<div data-find-root="notes"><p>Acme</p></div>` +
        `<aside aria-hidden="true"><div data-find-root="summary"><p>Acme</p></div></aside>`,
    );
    expect(found(el, "acme")).toEqual(["notes:Acme"]);
    expect([...drawnRoots(el)]).toEqual(["notes"]);
  });

  it("still counts its roots while a modal hides the page behind it", () => {
    const app = page(`<main><div data-find-root="notes"><p>Acme</p></div></main>`);
    app.setAttribute("aria-hidden", "true");
    expect(found(app.querySelector("main")!, "acme")).toEqual(["notes:Acme"]);
  });

  it("folds accents the way search does", () => {
    const el = page(`<div data-find-root="notes"><p>Møte med Bjørn</p></div>`);
    expect(found(el, "mote bjorn")).toEqual(["notes:Møte", "notes:Bjørn"]);
    expect(found(el, "bjørn")).toEqual(["notes:Bjørn"]);
  });

  it("matches across inline formatting but never across paragraphs", () => {
    const el = page(`<div data-find-root="notes"><p>Ac<b>me</b> and ac</p><p>me</p></div>`);
    expect(found(el, "acme")).toEqual(["notes:Acme"]);
  });

  it("skips UI marked as not content, and text fields", () => {
    const el = page(
      `<div data-find-root="transcript">` +
        `<div><span data-find-skip>12:04</span> Hege</div>` +
        `<textarea>12:04</textarea><div>at 12:04 sharp</div></div>`,
    );
    expect(found(el, "12:04")).toEqual(["transcript:12:04"]);
  });

  it("finds nothing for an empty query", () => {
    const el = page(`<div data-find-root="notes"><p>Acme</p></div>`);
    expect(found(el, "  ")).toEqual([]);
  });
});

describe("findHits", () => {
  const data = {
    notes: "",
    summary: "Acme signed",
    transcript: ["Hege\nacme and acme", "nothing", "Acme"],
  };

  it("counts a reader's rows and a part that isn't drawn from the note's text", () => {
    const hits = findHits(data, [], new Set(), ["acme"]);
    expect(hits).toEqual([
      { root: "summary", row: null, nth: 0 },
      { root: "transcript", row: 0, nth: 0 },
      { root: "transcript", row: 0, nth: 1 },
      { root: "transcript", row: 2, nth: 0 },
    ]);
  });

  it("counts a drawn part from the page, and finds a hit's match in its row", () => {
    const el = page(
      `<div data-find-root="summary"><p>Acme, acme</p></div>` +
        `<div data-find-root="transcript"><div data-index="2">Acme</div></div>`,
    );
    const drawn = findMatches(el, ["acme"]);
    const hits = findHits(data, drawn, drawnRoots(el), ["acme"]);
    expect(hits.filter((h) => h.root === "summary")).toHaveLength(2);
    expect(drawnMatch({ root: "transcript", row: 2, nth: 0 }, drawn)?.range.toString()).toBe("Acme");
    expect(drawnMatch({ root: "transcript", row: 0, nth: 0 }, drawn)).toBeNull();
  });
});

describe("paintMatches", () => {
  it("paints every match and puts the current one on top", () => {
    const registry = fakeHighlights();
    const el = page(`<div data-find-root="notes"><p>acme, acme</p></div>`);
    const matches = findMatches(el, ["acme"]);

    paintMatches(matches, matches[1]);
    expect(registry.get("humla-find")?.ranges).toHaveLength(2);
    expect(registry.get("humla-find-current")?.ranges[0]).toBe(matches[1].range);
    expect(registry.get("humla-find-current")?.priority).toBe(1);

    clearMatches();
    expect(registry.size).toBe(0);
  });

  it("does nothing where the highlight API is missing", () => {
    fakeHighlights({ missing: true });
    const el = page(`<div data-find-root="notes"><p>acme</p></div>`);
    expect(() => paintMatches(findMatches(el, ["acme"]), null)).not.toThrow();
  });
});
