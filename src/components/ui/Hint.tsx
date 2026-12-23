import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";

/** A round icon that stands in for a line of text, which shows while the
 *  pointer or the keyboard is on it. */
export function Hint({ text, tone = "info" }: { text: string; tone?: "info" | "warning" }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* The panel counts as inside for React, so moving onto the text isn't leaving. */}
      <span
        className="inline-flex shrink-0"
        onPointerEnter={() => setOpen(true)}
        onPointerLeave={() => setOpen(false)}
      >
        <PopoverTrigger
          aria-label={text}
          aria-haspopup={undefined}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onClick={(e) => {
            // Radix would close what the pointer has just opened.
            e.preventDefault();
            setOpen(true);
          }}
          className={cn(
            "relative grid h-[22px] w-[22px] place-items-center rounded-full transition-colors",
            // Reaches up to the text, so the pointer can move onto it.
            "before:absolute before:-inset-x-px before:-inset-y-[5px]",
            tone === "warning"
              ? "bg-[color-mix(in_srgb,var(--color-warning)_20%,transparent)] text-[var(--color-warning-text)] data-[state=open]:bg-[color-mix(in_srgb,var(--color-warning)_38%,transparent)]"
              : "bg-[var(--color-pill-hover)] text-[var(--color-text-muted)] data-[state=open]:bg-[color-mix(in_srgb,var(--color-text)_14%,transparent)] data-[state=open]:text-[var(--color-text)]",
          )}
        >
          {tone === "warning" ? (
            <TriangleAlert size={13} strokeWidth={2.2} aria-hidden className="-mt-px" />
          ) : (
            <LetterI />
          )}
        </PopoverTrigger>
        <PopoverContent
          role="tooltip"
          side="top"
          sideOffset={4}
          className="w-72 p-3 text-xs leading-relaxed"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // Closes the text only, not the dialog around it.
          onEscapeKeyDown={(e) => e.stopPropagation()}
        >
          {text}
        </PopoverContent>
      </span>
    </Popover>
  );
}

/** Lucide's `Info` without its ring, since the button is the ring. */
function LetterI() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M12 16.5v-5M12 7.5h.01" />
    </svg>
  );
}
