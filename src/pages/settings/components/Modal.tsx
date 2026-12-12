import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// Portalled to <body>: callers sit inside z-indexed subtrees that the context
// panel would otherwise paint over.
export function Modal({
  open,
  onClose,
  children,
  title,
  showHeader = true,
  size = "md",
  padded = true,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
  showHeader?: boolean;
  size?: "md" | "sm" | "settings";
  padded?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Callers pass inline closures; keyed on them, the effect would re-run on
  // every render and pull focus back to the first field while the user types.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    if (!panel) return;
    const previouslyFocused = document.activeElement;
    const focusables = () => Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter(el => el.tabIndex >= 0 && !el.closest("[inert], [hidden], [aria-hidden=true]") &&
        (typeof el.checkVisibility !== "function" || el.checkVisibility({ visibilityProperty: true })));

    (focusables()[0] ?? panel).focus();

    // Portalled controls and nested dialogs handle their own keys first.
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const layers = document.querySelectorAll("[data-humla-dialog]");
      if (layers[layers.length - 1] !== panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === "Tab") {
        const active = document.activeElement;
        if (active?.closest("[data-radix-popper-content-wrapper]") && !panel.contains(active)) return;
        const items = focusables();
        const first = items[0] ?? panel;
        const last = items.at(-1) ?? panel;
        if (!panel.contains(active) || active === panel || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center"
    >
      <div
        className="absolute inset-0 bg-black/50"
        data-testid={size === "settings" ? "settings-backdrop" : undefined}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panelRef}
        data-humla-dialog
        tabIndex={-1}
        className={
          size === "settings"
            ? "relative z-10 w-[min(56rem,calc(100vw-3rem))] h-[min(42rem,calc(100vh-4rem))] overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-canvas)] shadow-xl outline-none"
            : // Surface, not canvas: in warm dark canvas is invisible against the backdrop.
              "relative z-10 max-h-[calc(100vh-4rem)] overflow-y-auto bg-[var(--color-surface)] rounded-lg shadow-xl outline-none " +
              (size === "sm"
                ? "max-w-md w-[min(30rem,calc(100vw-3rem))]"
                : "max-w-2xl w-[min(48rem,calc(100vw-3rem))]")
        }
      >
        {title && showHeader && (
          <div className="px-6 py-4 border-b border-[var(--color-line)]">
            <h2 className="text-lg font-medium">{title}</h2>
          </div>
        )}
        {padded ? <div className="px-6 py-5">{children}</div> : children}
      </div>
    </div>,
    document.body,
  );
}
