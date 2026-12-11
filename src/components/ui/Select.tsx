import { useRef, useState, type ReactNode } from "react";
import * as RadixSelect from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";
import { floatingSurface, rowClass, rowHighlightClass } from "./surface";

// Compact popover select (Claude-desktop style): a quiet trigger showing the
// current value + chevron, opening a styled listbox with a check on the
// selected row. Same public API as ever.
//
// Radix `Select` underneath since #114 — it brings the arrow keys and typeahead
// this control never had (picking a language out of ~100 options was
// mouse-or-nothing), plus collision-aware placement and the ARIA listbox
// wiring, replacing ~130 lines of hand-rolled measurement and dismissal.
//
// The listbox is portalled. Several callers (ImportDialog, SettingsDialog) sit
// inside a dialog whose *content panel* is `overflow-y-auto`, which clips an
// in-flow absolutely-positioned child; portalling escapes that. We aim the
// portal at the nearest `[role="dialog"]` ancestor when there is one — that
// clears the panel's clip while staying inside `within(dialog)` queries in
// tests and inside the dialog for assistive tech. Falls back to <body>.
//
// `className` overrides the trigger's chrome for callers that need a different
// shape (onboarding's full-width form fields); the listbox is always the shared
// floating surface.

// Radix reserves the empty string: `Select.Root value=""` means "nothing
// chosen", and an `Item` with an empty value throws outright. Several callers
// legitimately have one — the "Choose a model…" / "Choose a member…" placeholder
// row — so encode it on the way in and decode on the way out, leaving the
// public API a plain string.
const NO_SELECTION = "__empty__";
const toRadixValue = (v: string) => (v === "" ? NO_SELECTION : v);
const fromRadixValue = (v: string) => (v === NO_SELECTION ? "" : v);

/** The trigger's chrome, for a control that should sit in a row of Selects. */
export const selectTriggerClass =
  "inline-flex items-center gap-1.5 max-w-[260px] px-2.5 py-1.5 rounded-md text-sm border border-[var(--color-line-visible)] bg-[var(--color-surface)] hover:bg-[var(--color-pill-hover)] transition-colors disabled:opacity-50";

export type SelectOption = {
  value: string;
  label: string;
  /** A second, quieter line under the label in the list. */
  meta?: ReactNode;
  /** Shown before the label in the list. */
  icon?: ReactNode;
  /** Right-aligned in the list row, before the check. */
  trailing?: ReactNode;
  /** Consecutive options with the same group key are listed under its label. */
  group?: { key: string; label: ReactNode };
  disabled?: boolean;
};

export function Select({
  value,
  onChange,
  options,
  id,
  ariaLabel,
  className,
  disabled,
  placeholder,
  contentClassName,
  triggerIcon,
}: {
  value: string;
  onChange: (v: string) => void;
  options: SelectOption[];
  // Optional id placed on the trigger (a labelable element) so an external
  // <label htmlFor> can name this control.
  id?: string;
  /** Names the control where there's no visible <label> to point at it. */
  ariaLabel?: string;
  /** Overrides trigger chrome — e.g. a full-width form field in onboarding. */
  className?: string;
  disabled?: boolean;
  /** Shown when `value` matches no option (and none is the empty string). */
  placeholder?: string;
  /** Extra classes for the listbox surface, e.g. a wider one. */
  contentClassName?: string;
  /** Shown before the value on the trigger. */
  triggerIcon?: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Resolved when the listbox opens rather than in a ref callback, which would
  // re-run on every render.
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const current = options.find((o) => o.value === value);

  const item = (o: SelectOption) => (
    <RadixSelect.Item
      key={o.value}
      value={toRadixValue(o.value)}
      disabled={o.disabled}
      className={cn(
        rowClass,
        rowHighlightClass,
        "gap-2 data-[state=checked]:text-[var(--color-text)]",
      )}
    >
      {o.icon}
      {o.meta ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <RadixSelect.ItemText>
            <span className="truncate">{o.label}</span>
          </RadixSelect.ItemText>
          <span className="text-xs text-[var(--color-text-muted)]">{o.meta}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">
          <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
        </span>
      )}
      {o.trailing}
      <span className="grid w-3.5 shrink-0 place-items-center">
        <RadixSelect.ItemIndicator>
          <Check size={14} strokeWidth={2} className="text-[var(--color-accent-text)]" aria-hidden />
        </RadixSelect.ItemIndicator>
      </span>
    </RadixSelect.Item>
  );

  return (
    <RadixSelect.Root
      value={toRadixValue(value)}
      onValueChange={(v) => onChange(fromRadixValue(v))}
      onOpenChange={(open) => {
        if (open) setContainer(triggerRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null);
      }}
    >
      <RadixSelect.Trigger
        id={id}
        // A `combobox` takes no name from its own content, so the trigger would
        // be nameless where the caller doesn't wrap it in a <label htmlFor>.
        // Fall back to the current value — the same name the old plain <button>
        // derived from its text — and stay out of the way when there IS a label.
        aria-label={ariaLabel ?? (id ? undefined : (current?.label ?? value))}
        ref={triggerRef}
        disabled={disabled}
        className={cn(selectTriggerClass, className)}
      >
        {triggerIcon}
        <span className="truncate">{current?.label ?? placeholder ?? value}</span>
        {triggerIcon && <span className="flex-1" />}
        <RadixSelect.Icon asChild>
          <ChevronDown
            size={13}
            strokeWidth={1.8}
            className="shrink-0 text-[var(--color-text-muted)] transition-transform data-[state=open]:rotate-180"
            aria-hidden
          />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal container={container ?? undefined}>
        <RadixSelect.Content
          position="popper"
          align="end"
          {...floatingSurface({
            radixPrefix: "select",
            maxHeight: 256,
            className: cn(
              "max-w-[300px] min-w-[var(--radix-select-trigger-width)] [--flag-ring:var(--color-canvas)]",
              contentClassName,
            ),
          })}
          // Escape dismisses the listbox only. Radix's handler sits on
          // `document`, so stopping propagation here keeps the key away from
          // the settings dialog's window listener — which would otherwise close
          // the whole dialog out from under the user.
          onEscapeKeyDown={(e) => e.stopPropagation()}
        >
          <RadixSelect.Viewport>
            {groupRuns(options).map((run, i) =>
              run.group ? (
                <RadixSelect.Group key={run.group.key}>
                  <RadixSelect.Label
                    className={cn(
                      "flex items-center gap-1.5 px-2.5 pb-0.5 text-xs text-[var(--color-text-muted)]",
                      i === 0 ? "pt-1.5" : "pt-2.5",
                    )}
                  >
                    {run.group.label}
                  </RadixSelect.Label>
                  {run.options.map(item)}
                </RadixSelect.Group>
              ) : (
                run.options.map(item)
              ),
            )}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

/** `options` cut into runs that share a group (or have none). */
function groupRuns(options: SelectOption[]): { group?: SelectOption["group"]; options: SelectOption[] }[] {
  const runs: { group?: SelectOption["group"]; options: SelectOption[] }[] = [];
  for (const o of options) {
    const last = runs[runs.length - 1];
    if (last && last.group?.key === o.group?.key) last.options.push(o);
    else runs.push({ group: o.group, options: [o] });
  }
  return runs;
}
