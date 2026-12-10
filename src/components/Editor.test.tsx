import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { NoteEditor } from "./Editor";

// How a table copied from a chat answer arrives on the clipboard.
const PASTED_TABLE =
  "<table><thead><tr><th>Action</th><th>Owner</th><th>Deadline</th></tr></thead>" +
  "<tbody><tr><td>Send updated quote</td><td>Alice</td><td>Friday</td></tr></tbody></table>";

function paste(target: Element, html: string, text = "") {
  fireEvent.paste(target, {
    clipboardData: {
      types: html ? ["text/html", "text/plain"] : ["text/plain"],
      getData: (type: string) => (type === "text/html" ? html : type === "text/plain" ? text : ""),
    },
  });
}

function savedRows(onChange: ReturnType<typeof vi.fn>) {
  const saved = new DOMParser().parseFromString(lastSaved(onChange), "text/html");
  return [...saved.querySelectorAll("tr")].map((tr) =>
    [...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
  );
}

function lastSaved(onChange: ReturnType<typeof vi.fn>): string {
  return onChange.mock.calls.at(-1)?.[0] ?? "";
}

describe("NoteEditor", () => {
  // Opening a note must never rewrite its body: a save here syncs a change
  // the user never made to every device.
  it.each([
    ["a heading", "<h2>Title</h2>"],
    ["a list", "<ul><li><p>one</p></li></ul>"],
    ["a quote", "<blockquote><p>q</p></blockquote>"],
  ])("leaves a body ending in %s alone when the note re-renders", (_, html) => {
    const onChange = vi.fn();
    const { rerender } = render(<NoteEditor initialHTML={html} onChange={onChange} />);
    rerender(<NoteEditor initialHTML={html} onChange={onChange} />);
    rerender(<NoteEditor initialHTML={html} onChange={onChange} editable={false} />);
    rerender(<NoteEditor initialHTML={html} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a pasted table's rows and cells", () => {
    const onChange = vi.fn();
    const { container } = render(<NoteEditor initialHTML="<p></p>" onChange={onChange} />);
    paste(container.querySelector(".ProseMirror")!, PASTED_TABLE);

    expect(savedRows(onChange)).toEqual([
      ["Action", "Owner", "Deadline"],
      ["Send updated quote", "Alice", "Friday"],
    ]);
    expect(lastSaved(onChange).match(/<th/g)).toHaveLength(3);
  });

  // What a chat's Copy button puts on the clipboard: Markdown, no HTML.
  it("turns a pasted Markdown table into a table", () => {
    const onChange = vi.fn();
    const { container } = render(<NoteEditor initialHTML="<p></p>" onChange={onChange} />);
    paste(
      container.querySelector(".ProseMirror")!,
      "",
      "Action items:\n\n| Action | Owner |\n| --- | --- |\n| Send updated quote | Alice |",
    );
    expect(savedRows(onChange)).toEqual([
      ["Action", "Owner"],
      ["Send updated quote", "Alice"],
    ]);
    expect(lastSaved(onChange)).toContain("<p>Action items:</p>");
  });

  // A code editor copies Markdown with highlighted HTML beside it.
  it("reads the Markdown when the pasted HTML holds no table", () => {
    const onChange = vi.fn();
    const { container } = render(<NoteEditor initialHTML="<p></p>" onChange={onChange} />);
    paste(
      container.querySelector(".ProseMirror")!,
      '<div><span style="color:#999">| A | B |</span><br><span>| - | - |</span><br><span>| 1 | 2 |</span></div>',
      "| A | B |\n| - | - |\n| 1 | 2 |",
    );
    expect(savedRows(onChange)).toEqual([["A", "B"], ["1", "2"]]);
  });

  it("pastes plain text without a table as paragraphs", () => {
    const onChange = vi.fn();
    const { container } = render(<NoteEditor initialHTML="<p></p>" onChange={onChange} />);
    paste(container.querySelector(".ProseMirror")!, "", "one | two\nthree");
    expect(lastSaved(onChange)).toBe("<p>one | two</p><p>three</p>");
  });

  it("leaves a body holding a table alone when the note re-renders", () => {
    const pasted = vi.fn();
    const { container, unmount } = render(<NoteEditor initialHTML="<p></p>" onChange={pasted} />);
    paste(container.querySelector(".ProseMirror")!, PASTED_TABLE);
    const html = lastSaved(pasted);
    unmount();

    const onChange = vi.fn();
    const { rerender } = render(<NoteEditor initialHTML={html} onChange={onChange} />);
    rerender(<NoteEditor initialHTML={html} onChange={onChange} editable={false} />);
    rerender(<NoteEditor initialHTML={html} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
  });
});
