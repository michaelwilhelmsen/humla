import { Extension } from "@tiptap/react";
import { Plugin } from "@tiptap/pm/state";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import { toHtml } from "hast-util-to-html";
import { escapeHtml } from "./escapeHtml";

const gfm = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

// Markup a paste's HTML carries beyond plain lines; such HTML is pasted as it is.
const RICH_HTML = /<(h[1-6]|li|pre|code|strong|b|em|i|a|blockquote|table|img)[\s>]/i;

/**
 * HTML for pasted plain text holding a GFM pipe table, or null when it holds
 * none. Only the tables are read as Markdown; every other line becomes a
 * paragraph of its own text, as a plain-text paste does.
 */
export function pastedTextToHtml(text: string): string | null {
  if (!text.includes("|")) return null;
  const tables = gfm.parse(text).children.filter((node) => node.type === "table");
  if (tables.length === 0) return null;

  let html = "";
  let from = 0;
  for (const table of tables) {
    html += paragraphs(text.slice(from, table.position?.start.offset));
    html += toHtml(gfm.runSync({ type: "root", children: [table] })).replace(/>\s+</g, "><");
    from = table.position?.end.offset ?? text.length;
  }
  return html + paragraphs(text.slice(from));
}

function paragraphs(text: string): string {
  return text
    .split(/(?:\r\n?|\n)+/)
    .filter((line) => line !== "")
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

/** Pastes a Markdown table that arrives as plain text as a table. */
export const MarkdownTablePaste = Extension.create({
  name: "markdownTablePaste",
  addProseMirrorPlugins() {
    // pasteHTML hands the same event to handlePaste again.
    let pasting = false;
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (pasting || !data || view.state.selection.$from.parent.type.spec.code) return false;
            if (RICH_HTML.test(data.getData("text/html"))) return false;
            const html = pastedTextToHtml(data.getData("text/plain"));
            if (!html) return false;
            pasting = true;
            try {
              return view.pasteHTML(html, event);
            } finally {
              pasting = false;
            }
          },
        },
      }),
    ];
  },
});
