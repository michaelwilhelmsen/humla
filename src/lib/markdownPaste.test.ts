import { afterEach, describe, expect, it } from "vitest";
import { fireEvent } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownTablePaste, pastedTextToHtml } from "./markdownPaste";
import { tableRows } from "../test/tableRows";

function blocks(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return { doc, tags: [...doc.body.children].map((el) => el.tagName.toLowerCase()) };
}

describe("pastedTextToHtml", () => {
  it("is null for text without a table", () => {
    expect(pastedTextToHtml("Just a line\n| not | a table")).toBeNull();
    expect(pastedTextToHtml("")).toBeNull();
  });

  it("turns a pipe table into a table and keeps the lines around it", () => {
    const html = pastedTextToHtml(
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
    const { tags, doc } = blocks(html);
    expect(tags).toEqual(["p", "table", "p", "p"]);
    expect(tableRows(html)).toEqual([
      ["#", "Action", "Owner", "Deadline"],
      ["1", "Send updated quote", "Alice", "Friday"],
      ["2", "Book site visit", "Bob", "Next week"],
    ]);
    expect(doc.querySelectorAll("th")).toHaveLength(4);
    expect(doc.body.lastElementChild?.textContent).toBe("Room 4");
  });

  it("keeps inline formatting and escaped pipes inside cells", () => {
    const html = pastedTextToHtml("| A | B |\n| - | - |\n| **ship** it | this \\| that |")!;
    expect(tableRows(html)[1]).toEqual(["ship it", "this | that"]);
    expect(blocks(html).doc.querySelector("td strong")?.textContent).toBe("ship");
  });

  it("leaves text outside the table as text, markup included", () => {
    const { doc } = blocks(pastedTextToHtml("<b>not bold</b>\n\n| A |\n| - |\n| 1 |")!);
    expect(doc.querySelector("b")).toBeNull();
    expect(doc.body.firstElementChild?.textContent).toBe("<b>not bold</b>");
  });
});

describe("MarkdownTablePaste", () => {
  const TABLE = "| A | B |\n| - | - |\n| 1 | 2 |";
  let editor: Editor;
  afterEach(() => editor.destroy());

  function pasteInto(content: string, at: number, text: string, html = "") {
    editor = new Editor({ extensions: [StarterKit, TableKit, MarkdownTablePaste], content });
    editor.commands.setTextSelection(at);
    fireEvent.paste(editor.view.dom, {
      clipboardData: {
        types: html ? ["text/html", "text/plain"] : ["text/plain"],
        getData: (type: string) => (type === "text/html" ? html : type === "text/plain" ? text : ""),
      },
    });
    return editor.getHTML();
  }

  it("joins the lines around the table to the paragraph it lands in, as a text paste does", () => {
    const html = pasteInto("<p>foobar</p>", 4, `before\n\n${TABLE}\n\nafter`);
    const { tags, doc } = blocks(html);
    expect(tags).toEqual(["p", "table", "p"]);
    expect(doc.body.firstElementChild?.textContent).toBe("foobefore");
    expect(doc.body.lastElementChild?.textContent).toBe("afterbar");
    expect(tableRows(html)).toEqual([["A", "B"], ["1", "2"]]);
  });

  it("leaves rich HTML to the HTML paste, even when its text holds a table", () => {
    const html = pasteInto(
      "<p></p>",
      1,
      `Setup\n\n${TABLE}`,
      `<h2>Setup</h2><pre><code>${TABLE}</code></pre>`,
    );
    expect(html).toContain("<h2>Setup</h2>");
    expect(html).not.toContain("<table");
  });
});
