import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NoteEditor } from "./Editor";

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

  it("renders inline math nodes from saved HTML without emitting a spurious update", () => {
    const onChange = vi.fn();
    const html = '<p>Formula <span data-type="inline-math" data-latex="NH_4^+">$NH_4^+$</span></p>';
    const { container } = render(<NoteEditor initialHTML={html} onChange={onChange} />);
    expect(container.querySelector('.katex')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
