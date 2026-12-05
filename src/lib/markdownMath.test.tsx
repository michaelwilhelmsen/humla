import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Markdown } from "../components/Markdown";
import { preprocessSingleDollarMath } from "./markdownMath";

function renderMd(source: string) {
  return render(<Markdown source={source} />);
}

describe("Markdown currency-safe single-dollar math", () => {
  it.each([
    "from $5 per seat to $7 per seat",
    "Price is $5-$10 or $5–$10 or $5/$10",
    "It costs $500 and saves $200",
    "($5 to $10)",
    "$1,200.50 to $2,500.00",
    "($5M-$10M)",
    "$ 5 and $ 7",
    "from $A to $B",
    "costs \\$x\\$ in prose",
  ])("keeps currency and non-math text plain: %s", (text) => {
    const { container } = renderMd(text);
    expect(container.querySelector(".katex")).toBeNull();
  });

  it.each([
    ["$AB = 6$", "AB"],
    ["Gegeven: $AB = 6$, $AC = 5$ en $BC = 10$.", "BC"],
    ["$10^2 = 5^2 + 6^2 - 2(5)(6) \\cdot \\cos(A)$", "cos"],
    ["$x = 5$", "x"],
    ["$\\frac{39}{60}$", "39"],
    ["$\\cos^{-1}(-39/60) \\approx 130,5^\\circ$", "130"],
    ["$\\$5 + x$", "5"],
  ])("renders valid single-dollar math: %s", (text, expectedText) => {
    const { container } = renderMd(text);
    const katex = container.querySelector(".katex");
    expect(katex).not.toBeNull();
    expect(container.textContent).toContain(expectedText);
  });

  it("renders single-dollar formulas inside GFM tables", () => {
    const table = [
      "| Ion | Formula |",
      "| --- | --- |",
      "| Ammonium | $NH_4^+$ |",
      "| Sulfaat | $SO_4^{2-}$ |",
    ].join("\n");
    const { container } = renderMd(table);
    expect(container.querySelectorAll("table .katex")).toHaveLength(2);
  });

  it("renders math while leaving currency in the same sentence as plain text", () => {
    const { container } = renderMd("From $5 to $7 per seat, where $x = 2$.");
    expect(container.querySelectorAll(".katex")).toHaveLength(1);
    expect(container.textContent).toContain("$5 to $7 per seat");
  });

  it("renders block display math with $$...$$", () => {
    const { container } = renderMd("$$\na^2 + b^2 = c^2\n$$");
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("ignores single-dollar math inside inline code and fenced code blocks", () => {
    const { container } = renderMd("Inline `$x^2$`\n\n```ts\nconst y = '$a + b$';\n```");
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.querySelector("code")?.textContent).toBe("$x^2$");
    expect(container.querySelector("pre code")?.textContent).toContain("$a + b$");
  });

  it("does not span single-dollar math across newlines", () => {
    expect(preprocessSingleDollarMath("line one $a\nline two b$")).toBe("line one $a\nline two b$");
  });
});
