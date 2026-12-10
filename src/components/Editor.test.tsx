import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { NoteEditor } from "./Editor";

// How a table copied from a chat answer arrives on the clipboard.
const PASTED_TABLE =
  "<table><thead><tr><th>Action</th><th>Owner</th><th>Deadline</th></tr></thead>" +
  "<tbody><tr><td>Send updated quote</td><td>Alice</td><td>Friday</td></tr></tbody></table>";

function paste(target: Element, html: string) {
  fireEvent.paste(target, {
    clipboardData: {
      types: ["text/html", "text/plain"],
      getData: (type: string) => (type === "text/html" ? html : ""),
    },
  });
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

    const saved = new DOMParser().parseFromString(lastSaved(onChange), "text/html");
    const rows = [...saved.querySelectorAll("tr")].map((tr) =>
      [...tr.querySelectorAll("th, td")].map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ["Action", "Owner", "Deadline"],
      ["Send updated quote", "Alice", "Friday"],
    ]);
    expect(saved.querySelectorAll("th")).toHaveLength(3);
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
