import { Extension } from "@tiptap/react";
import { Plugin } from "@tiptap/pm/state";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import { toHtml } from "hast-util-to-html";

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

/**
 * HTML for pasted plain text holding a GFM pipe table, or null when it holds
 * none. Only the tables are read as Markdown; every other line becomes a
 * paragraph of its own text, as a plain-text paste does without a table.
 */
export function markdownTablesToHtml(text: string): string | null {
  if (!text.includes("|")) return null;
  const tree = markdown.parse(text);
  if (!tree.children.some((node) => node.type === "table")) return null;

  return tree.children
    .map((node) => {
      if (node.type === "table") {
        return toHtml(markdown.runSync({ type: "root", children: [node] }));
      }
      const source = text.slice(node.position?.start.offset, node.position?.end.offset);
      return source
        .split(/(?:\r\n?|\n)+/)
        .filter((line) => line.trim() !== "")
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join("");
    })
    .join("");
}

/** Pastes a Markdown table that arrives as plain text as a table. */
export const MarkdownTablePaste = Extension.create({
  name: "markdownTablePaste",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (!data || view.state.selection.$from.parent.type.spec.code) return false;
            if (data.getData("text/html").includes("<table")) return false;
            const html = markdownTablesToHtml(data.getData("text/plain"));
            if (!html) return false;
            return editor.commands.insertContent(html);
          },
        },
      }),
    ];
  },
});

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
