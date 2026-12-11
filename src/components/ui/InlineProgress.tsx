import { X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { ProgressTrack } from "./ProgressTrack";

/** A short progress bar for a row, with its percent and an optional cancel. */
export function InlineProgress({
  percent,
  label,
  onCancel,
}: {
  /** 0–100, or null while the size is unknown. */
  percent: number | null;
  label: string;
  onCancel?: () => void;
}) {
  const { t } = useLingui();
  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      <ProgressTrack value={percent === null ? null : percent / 100} label={label} className="w-16" />
      {percent !== null && (
        <span className="w-8 text-right text-xs tabular-nums text-[var(--color-text-muted)]">{percent}%</span>
      )}
      {onCancel && (
        <button type="button" onClick={onCancel} aria-label={t`Cancel download`} className="nd-btn-icon nd-btn-icon-sm">
          <X size={14} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    </span>
  );
}
