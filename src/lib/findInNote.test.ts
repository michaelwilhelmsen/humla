import { afterEach, describe, expect, it } from "vitest";
import { clearMatches, findMatches, paintMatches } from "./findInNote";
import { searchTerms } from "./noteSearch";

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

describe("paintMatches", () => {
  const g = globalThis as unknown as { CSS?: unknown; Highlight?: unknown };
  const saved = { CSS: g.CSS, Highlight: g.Highlight };
  afterEach(() => {
    g.CSS = saved.CSS;
    g.Highlight = saved.Highlight;
  });

  it("paints every match and puts the current one on top", () => {
    const registry = new Map<string, { ranges: Range[]; priority: number }>();
    g.CSS = { highlights: registry };
    g.Highlight = class {
      ranges: Range[];
      priority = 0;
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    };
    const el = page(`<div data-find-root="notes"><p>acme, acme</p></div>`);
    const matches = findMatches(el, ["acme"]);

    paintMatches(matches, 1);
    expect(registry.get("humla-find")?.ranges).toHaveLength(2);
    expect(registry.get("humla-find-current")?.ranges[0]).toBe(matches[1].range);
    expect(registry.get("humla-find-current")?.priority).toBe(1);

    clearMatches();
    expect(registry.size).toBe(0);
  });

  it("does nothing where the highlight API is missing", () => {
    g.CSS = undefined;
    const el = page(`<div data-find-root="notes"><p>acme</p></div>`);
    expect(() => paintMatches(findMatches(el, ["acme"]), 0)).not.toThrow();
  });
});
