import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { SLASH_ITEMS } from "./slash";

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

describe("SLASH_ITEMS", () => {
  it("Table replaces the typed command with a 3×3 table under a header row", () => {
    editor = new Editor({ extensions: [StarterKit, TableKit], content: "<p>/table</p>" });
    const table = SLASH_ITEMS.find((i) => i.title === "Table")!;
    table.command({ editor, range: { from: 1, to: 7 } });

    const doc = new DOMParser().parseFromString(editor.getHTML(), "text/html");
    const rows = [...doc.querySelectorAll("tr")];
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelectorAll("th")).toHaveLength(3);
    expect(rows[1].querySelectorAll("td")).toHaveLength(3);
    expect(doc.body.textContent).not.toContain("/table");
  });
});
