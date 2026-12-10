import { describe, expect, it } from "vitest";
import { markdownTablesToHtml } from "./markdownPaste";

function parse(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = [...doc.body.children].map((el) => el.tagName.toLowerCase());
  const rows = [...doc.querySelectorAll("tr")].map((tr) =>
    [...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
  );
  return { doc, blocks, rows };
}

describe("markdownTablesToHtml", () => {
  it("is null for text without a table", () => {
    expect(markdownTablesToHtml("Just a line\n| not | a table")).toBeNull();
    expect(markdownTablesToHtml("")).toBeNull();
  });

  it("turns a pipe table into a table and keeps the lines around it", () => {
    const html = markdownTablesToHtml(
      [
        "Action items:",
        "",
        "| # | Action | Owner | Deadline |",
        "|---|--------|:-----:|---------:|",
        "| 1 | Send updated quote | Alice | Friday |",
        "| 2 | Book site visit | Bob | Next week |",
        "",
        "Next meeting Monday",
        "Room 4",
      ].join("\n"),
    )!;
    const { blocks, rows, doc } = parse(html);
    expect(blocks).toEqual(["p", "table", "p", "p"]);
    expect(rows).toEqual([
      ["#", "Action", "Owner", "Deadline"],
      ["1", "Send updated quote", "Alice", "Friday"],
      ["2", "Book site visit", "Bob", "Next week"],
    ]);
    expect(doc.querySelectorAll("th")).toHaveLength(4);
    expect(doc.body.lastElementChild?.textContent).toBe("Room 4");
  });

  it("keeps inline formatting and escaped pipes inside cells", () => {
    const html = markdownTablesToHtml("| A | B |\n| - | - |\n| **ship** it | this \\| that |")!;
    const { rows, doc } = parse(html);
    expect(rows[1]).toEqual(["ship it", "this | that"]);
    expect(doc.querySelector("td strong")?.textContent).toBe("ship");
  });

  it("leaves text outside the table as text, markup included", () => {
    const html = markdownTablesToHtml("<b>not bold</b>\n\n| A |\n| - |\n| 1 |")!;
    const { doc } = parse(html);
    expect(doc.querySelector("b")).toBeNull();
    expect(doc.body.firstElementChild?.textContent).toBe("<b>not bold</b>");
  });
});
