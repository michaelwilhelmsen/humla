import { InputRule, Node, mergeAttributes } from "@tiptap/react";
import katex from "katex";

const CURRENCY_SAFE_INLINE_RE = /(?:^|[\s(])\$([^\s$](?:[^$\n]*[^\s\\$])?)\$([^\d\w$])$/;
const DOUBLE_DOLLAR_RE = /(?:^|[^\\$])\$\$([^$\n]+)\$\$$/;

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-latex") ?? "",
        renderHTML: (attrs) => ({ "data-latex": attrs.latex }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const latex = String(HTMLAttributes["data-latex"] ?? "");
    return [
      "span",
      mergeAttributes({ "data-type": "inline-math" }, HTMLAttributes),
      `$${latex}$`,
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("span");
      dom.setAttribute("data-type", "inline-math");
      dom.setAttribute("data-latex", node.attrs.latex);
      dom.className =
        "inline-block align-baseline px-0.5 rounded cursor-pointer hover:bg-[var(--color-pill-hover)]";

      const renderFormula = (latex: string) => {
        try {
          katex.render(latex, dom, { throwOnError: false });
        } catch {
          dom.textContent = `$${latex}$`;
        }
      };
      renderFormula(node.attrs.latex);

      dom.addEventListener("click", (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        e.stopPropagation();

        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (pos === undefined) return;

        const input = document.createElement("input");
        input.type = "text";
        input.value = node.attrs.latex;
        input.className =
          "px-1.5 py-0.5 text-sm rounded border border-[var(--color-line-visible)] bg-[var(--color-surface)] text-[var(--color-text)] outline-none";
        input.style.fontFamily = "var(--font-code)";
        input.style.width = `${Math.max(8, node.attrs.latex.length + 2)}ch`;

        dom.replaceChildren(input);
        input.focus();
        input.select();

        let done = false;
        const commit = (save: boolean) => {
          if (done) return;
          done = true;
          const next = input.value.trim();
          if (save && next !== node.attrs.latex) {
            if (next === "") {
              editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
            } else {
              editor
                .chain()
                .focus()
                .command(({ tr }) => {
                  tr.setNodeMarkup(pos, undefined, { latex: next });
                  return true;
                })
                .run();
            }
          } else {
            renderFormula(node.attrs.latex);
          }
        };

        input.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            commit(true);
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            commit(false);
          }
        });
        input.addEventListener("blur", () => commit(true));
      });

      return {
        dom,
        update(updated) {
          if (updated.type.name !== "mathInline") return false;
          dom.setAttribute("data-latex", updated.attrs.latex);
          renderFormula(updated.attrs.latex);
          return true;
        },
      };
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: CURRENCY_SAFE_INLINE_RE,
        handler: ({ state, range, match }) => {
          const latex = match[1];
          const trailing = match[2];
          if (!latex) return null;
          const leading = match[0].startsWith("$") ? "" : match[0][0];
          const from = range.from + leading.length;
          const { tr } = state;
          tr.replaceWith(from, range.to, [
            this.type.create({ latex }),
            state.schema.text(trailing),
          ]);
        },
      }),
      new InputRule({
        find: DOUBLE_DOLLAR_RE,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          const leading = match[0].startsWith("$$") ? "" : match[0][0];
          const from = range.from + leading.length;
          state.tr.replaceWith(from, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },
});
