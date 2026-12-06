import { onTestFinished } from "vitest";

export type FakeHighlight = { ranges: Range[]; priority: number };

const g = globalThis as unknown as { CSS?: unknown; Highlight?: unknown };

/**
 * Stands in for the CSS highlight registry, which jsdom lacks, until the test
 * ends, so it can see what find paints. With `missing`, the API is absent.
 */
export function fakeHighlights({ missing = false } = {}): Map<string, FakeHighlight> {
  const saved = { CSS: g.CSS, Highlight: g.Highlight };
  onTestFinished(() => {
    g.CSS = saved.CSS;
    g.Highlight = saved.Highlight;
  });
  const registry = new Map<string, FakeHighlight>();
  g.CSS = missing ? undefined : { highlights: registry };
  g.Highlight = class {
    ranges: Range[];
    priority = 0;
    constructor(...ranges: Range[]) {
      this.ranges = ranges;
    }
  };
  return registry;
}
