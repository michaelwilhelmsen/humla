import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../../lib/cn";

/**
 * A small action that says what a row is missing: "Add key", "Set up",
 * "Set up summaries" (accent), or "Try again" after a failure (danger).
 */
export function StatusChip({
  icon,
  tone = "accent",
  className,
  children,
  ...props
}: ComponentProps<"button"> & { icon?: ReactNode; tone?: "accent" | "danger" }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] transition-colors",
        tone === "accent"
          ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)] hover:bg-[var(--color-pill-hover)]"
          : "bg-[var(--color-pill-hover)] text-[var(--color-danger)] hover:bg-[var(--color-surface-2)]",
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}
