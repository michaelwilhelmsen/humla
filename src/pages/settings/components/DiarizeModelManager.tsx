import { Trans, useLingui } from "@lingui/react/macro";
import { ProgressTrack } from "../../../components/ui/ProgressTrack";
import { downloadProgress } from "../../../lib/diarizeEngine";
import type { DiarizeState } from "../types";
import { Btn } from "./Btn";
import { formatBytes } from "./format";

export function DiarizeModelManager({
  state,
  cost,
  onDownload,
  onDelete,
}: {
  state: DiarizeState;
  /** What downloading it costs, said before the user starts. */
  cost: string;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  if (state.downloading) {
    const { label, value } = downloadProgress(state.phase, state.fraction);
    return (
      <div className="flex flex-col gap-2">
        <div className="text-xs text-[var(--color-text-muted)]">{label}</div>
        <ProgressTrack value={value} label={label} />
      </div>
    );
  }

  if (state.status?.downloaded) {
    const size = state.status.sizeBytes ? formatBytes(state.status.sizeBytes) : null;
    return (
      <div className="flex flex-col gap-2">
        <div className="text-xs text-[var(--color-text-muted)]">
          {size ? t`Downloaded (${size})` : t`Downloaded`}
        </div>
        {state.status.path && (
          <div className="nd-code text-[var(--color-text-muted)] break-all">
            {state.status.path}
          </div>
        )}
        <div className="flex gap-2">
          <Btn onClick={onDelete}>
            <Trans>Delete model</Trans>
          </Btn>
        </div>
        <Messages state={state} />
      </div>
    );
  }

  // The files are here; only the Neural Engine warm-up is missing, which the
  // app runs at launch unless it already failed on this macOS.
  if (state.status?.needsWarmUp) {
    const failed = state.status.warmUpError;
    return (
      <div className="flex flex-col gap-2">
        <div className="text-xs text-[var(--color-text-muted)]">
          {failed == null
            ? t`Preparing for this Mac. About 2 minutes.`
            : failed
              ? t`Couldn’t be prepared for this version of macOS: ${failed}`
              : t`Couldn’t be prepared for this version of macOS.`}
        </div>
        <div className="flex gap-2">
          <Btn onClick={onDownload}>{failed != null ? t`Try again` : t`Prepare now`}</Btn>
          <Btn onClick={onDelete}>
            <Trans>Delete model</Trans>
          </Btn>
        </div>
        <Messages state={state} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-[var(--color-text-muted)]">
        <Trans>Not downloaded. {cost}</Trans>
      </div>
      <div className="flex gap-2">
        <Btn onClick={onDownload}>
          <Trans>Download model</Trans>
        </Btn>

      </div>
      <Messages state={state} />
    </div>
  );
}

function Messages({ state }: { state: DiarizeState }) {
  return (
    <>
      {state.flash && (
        <p
          className="text-xs px-2 py-1 rounded bg-[var(--color-pill-hover)] inline-block break-all"
          role="status"
        >
          {state.flash}
        </p>
      )}
      {state.error && (
        <p className="text-sm text-red-600 dark:text-red-400 break-all">
          {state.error}
        </p>
      )}
    </>
  );
}
