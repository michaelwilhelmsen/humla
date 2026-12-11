import type { ReactNode } from "react";
import { CircleCheck, Download, Trash2 } from "lucide-react";
import { useLingui } from "@lingui/react/macro";

/** One model in a list: its name, what it covers, its size, and one action. */
export function ModelRow({
  name,
  title,
  badge,
  size,
  action,
}: {
  name: string;
  /** What the model is, shown on hover over its name. */
  title?: string;
  /** Its languages as flags, or what it does as an icon. */
  badge: ReactNode;
  /** Its size, or a download in progress. */
  size: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5 py-2">
      <div className="min-w-0 flex-1 truncate text-sm" title={title}>
        {name}
      </div>
      {badge}
      <div className="min-w-16 text-right text-[13px] text-[var(--color-text-muted)]">{size}</div>
      <div className="flex w-7 shrink-0 justify-center">{action}</div>
    </div>
  );
}

export function InUseMark() {
  const { t } = useLingui();
  return (
    <span role="img" aria-label={t`In use`} title={t`In use`} className="grid h-7 w-7 place-items-center">
      <CircleCheck size={16} strokeWidth={1.8} className="text-[var(--color-accent-text)]" aria-hidden />
    </span>
  );
}

export function DeleteModelButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useLingui();
  return (
    <button type="button" onClick={onClick} aria-label={t`Delete ${name}`} className="nd-btn-icon nd-btn-icon-sm">
      <Trash2 size={15} strokeWidth={1.8} aria-hidden />
    </button>
  );
}

export function DownloadModelButton({
  name,
  onClick,
  disabled,
}: {
  name: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={t`Download ${name}`}
      className="nd-btn-icon nd-btn-icon-sm disabled:opacity-40"
    >
      <Download size={15} strokeWidth={1.8} aria-hidden />
    </button>
  );
}
