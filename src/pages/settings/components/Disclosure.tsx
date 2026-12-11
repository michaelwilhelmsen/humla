import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../../../lib/cn";

// Progressive-disclosure primitive: one "Advanced" per section keeps expert
// knobs out of sight until asked for. Collapsed by default; not persisted.
export function Disclosure({
  label,
  icon,
  className = "py-3.5",
  contentClassName = "mt-4 flex flex-col gap-5",
  children,
}: {
  label: string;
  /** Replaces the turning chevron. */
  icon?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    // No border of its own: inside a Section card the divide-y hairline
    // already separates it from the row above.
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
      >
        {icon ?? (
          <ChevronRight
            size={14}
            strokeWidth={1.8}
            className={cn("transition-transform", open && "rotate-90")}
            aria-hidden
          />
        )}
        {label}
      </button>
      {open && <div className={contentClassName}>{children}</div>}
    </div>
  );
}
