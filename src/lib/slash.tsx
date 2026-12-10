/* eslint-disable @typescript-eslint/no-explicit-any --
   The three suggestion callbacks below take Tiptap's `SuggestionProps`, which is
   generic over the editor and not exported in a usable shape; typing them by hand
   restates the plugin's internals and drifts on every Tiptap bump. */
import { Extension, ReactRenderer, type Editor, type Range } from "@tiptap/react";
import Suggestion, { type SuggestionOptions } from "@tiptap/suggestion";
import tippy, { type Instance as TippyInstance } from "tippy.js";
import { useEffect, useImperativeHandle, useState, forwardRef } from "react";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";

export type SlashItem = {
  title: string;
  hint?: string;
  command: (args: { editor: Editor; range: Range }) => void;
};

// Titles and hints are getters, so each read is in the language in force.
export const SLASH_ITEMS: SlashItem[] = [
  {
    get title() {
      return t`Heading 1`;
    },
    hint: "# ",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 1 }).run(),
  },
  {
    get title() {
      return t`Heading 2`;
    },
    hint: "## ",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 2 }).run(),
  },
  {
    get title() {
      return t`Heading 3`;
    },
    hint: "### ",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 3 }).run(),
  },
  {
    get title() {
      return t`Heading 4`;
    },
    hint: "#### ",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 4 }).run(),
  },
  {
    get title() {
      return t`Paragraph`;
    },
    get hint() {
      return t`Plain text`;
    },
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setParagraph().run(),
  },
  {
    get title() {
      return t`Bullet list`;
    },
    get hint() {
      return t({ message: "- item", comment: "Markdown example for a bullet list" });
    },
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    get title() {
      return t`Numbered list`;
    },
    get hint() {
      return t({ message: "1. item", comment: "Markdown example for a numbered list" });
    },
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    get title() {
      return t`Quote`;
    },
    get hint() {
      return t({ message: "> quote", comment: "Markdown example for a quote" });
    },
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    get title() {
      return t`Table`;
    },
    hint: "| a | b |",
    command: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    get title() {
      return t`Divider`;
    },
    hint: "---",
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
];

type ListProps = {
  items: SlashItem[];
  command: (item: SlashItem) => void;
};

type ListHandle = {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
};

const SlashList = forwardRef<ListHandle, ListProps>(({ items, command }, ref) => {
  const [selected, setSelected] = useState(0);

  useEffect(() => setSelected(0), [items]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === "ArrowDown") {
        setSelected((s) => (s + 1) % Math.max(items.length, 1));
        return true;
      }
      if (event.key === "ArrowUp") {
        setSelected((s) => (s - 1 + items.length) % Math.max(items.length, 1));
        return true;
      }
      if (event.key === "Enter") {
        const item = items[selected];
        if (item) command(item);
        return true;
      }
      return false;
    },
  }));

  if (items.length === 0) {
    return (
      <div className="slash-menu px-3 py-2 text-sm text-[var(--color-text-muted)]">
        <Trans>No matches</Trans>
      </div>
    );
  }

  return (
    <div className="slash-menu rounded-lg bg-[var(--color-surface)] border border-[var(--color-line)] shadow-lg overflow-hidden min-w-[220px] py-1">
      {items.map((item, i) => (
        <button
          key={item.title}
          onClick={() => command(item)}
          onMouseEnter={() => setSelected(i)}
          className={
            "w-full text-left flex items-center justify-between gap-3 px-3 py-1.5 text-sm " +
            (i === selected
              ? "bg-[var(--color-pill-hover)]"
              : "hover:bg-[var(--color-pill-hover)]")
          }
        >
          <span>{item.title}</span>
          {item.hint && (
            <span className="text-xs text-[var(--color-text-muted)] font-mono">
              {item.hint}
            </span>
          )}
        </button>
      ))}
    </div>
  );
});

SlashList.displayName = "SlashList";

type SlashOptions = { suggestion: Omit<SuggestionOptions<SlashItem, SlashItem>, "editor"> };

export const SlashCommand = Extension.create<SlashOptions>({
  name: "slashCommand",
  addOptions() {
    return {
      suggestion: {
        char: "/",
        startOfLine: false,
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashItem }) => {
          props.command({ editor, range });
        },
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },
});

export function makeSlashSuggestion() {
  return {
    items: ({ query }: { query: string }) => {
      const q = query.toLowerCase();
      return SLASH_ITEMS.filter((i) => i.title.toLowerCase().includes(q));
    },
    render: () => {
      let component: ReactRenderer<ListHandle, ListProps> | null = null;
      let popup: TippyInstance[] | null = null;

      return {
        onStart: (props: any) => {
          component = new ReactRenderer<ListHandle, ListProps>(SlashList, {
            props,
            editor: props.editor,
          });

          if (!props.clientRect) return;

          popup = tippy("body", {
            getReferenceClientRect: props.clientRect,
            appendTo: () => document.body,
            content: component.element,
            showOnCreate: true,
            interactive: true,
            trigger: "manual",
            placement: "bottom-start",
            offset: [0, 8],
            theme: "slash",
          });
        },
        onUpdate(props: any) {
          component?.updateProps(props);
          if (props.clientRect) {
            popup?.[0]?.setProps({ getReferenceClientRect: props.clientRect });
          }
        },
        onKeyDown(props: any) {
          if (props.event.key === "Escape") {
            popup?.[0]?.hide();
            return true;
          }
          return component?.ref?.onKeyDown(props) ?? false;
        },
        onExit() {
          popup?.[0]?.destroy();
          component?.destroy();
          popup = null;
          component = null;
        },
      };
    },
  };
}
