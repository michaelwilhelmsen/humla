import { useNavigate } from "react-router-dom";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRecordingStore, type ErrorKind } from "../lib/store";

// One heading per kind, so a failure says which action failed. An export used
// to arrive under "Recording issue", the heading for errors with no kind.
const HEADING: Record<ErrorKind, MessageDescriptor> = {
  recording: msg`Recording issue`,
  summary: msg`Summary failed`,
  title: msg`Couldn’t write a title`,
  export: msg`Export failed`,
  webhook: msg`Couldn’t send to webhook`,
};

export function Toaster() {
  const { t, i18n } = useLingui();
  const errors = useRecordingStore((s) => s.errors);
  const flashes = useRecordingStore((s) => s.flashes);
  const dismissError = useRecordingStore((s) => s.dismissError);
  const dismissFlash = useRecordingStore((s) => s.dismissFlash);
  const navigate = useNavigate();

  if (errors.length === 0 && flashes.length === 0) return null;

  return (
    <div className="no-drag fixed bottom-24 right-6 z-[60] flex flex-col gap-2 max-w-sm">
      {errors.map((e) => {
        // The backend routes some informational notices through the
        // recording_error channel (it has no severity field yet). The
        // cross-session speaker-unification notice is one of them — it's a
        // "heads up, here's what I merged; rename to adjust", not a failure.
        // Detect it by message shape and render it neutrally rather than as a
        // red error. (A backend severity field would be the cleaner fix.)
        const isNotice = /^Speaker unification detected/.test(e.message);
        return (
        <div
          key={`err-${e.id}`}
          className="flex items-start gap-3 px-4 py-3 rounded-lg bg-[var(--color-surface)] border border-[var(--color-line)] shadow-md text-sm"
        >
          <div className="flex-1">
            <div
              className={
                isNotice
                  ? "font-medium text-[var(--color-text)] mb-1"
                  : "font-medium text-red-600 dark:text-red-400 mb-1"
              }
            >
              {isNotice ? t`Speakers merged` : i18n._(HEADING[e.kind ?? "recording"])}
            </div>
            <div className="text-[var(--color-text)]">{e.message}</div>
            {/* Copy-coupled: error messages that mention "permission" or
                "Settings" (see Note.tsx's record pre-flight and the backend's
                recording_error strings) get a shortcut into Settings. */}
            {/permission|settings/i.test(e.message) && (
              <button
                onClick={() => { navigate("/settings"); dismissError(e.id); }}
                className="mt-2 text-xs underline text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              >
                <Trans>Open Settings</Trans>
              </button>
            )}
          </div>
          <button
            onClick={() => dismissError(e.id)}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            aria-label={t`Dismiss`}
          >×</button>
        </div>
        );
      })}
      {flashes.map((f) => (
        <div
          key={`flash-${f.id}`}
          className="flex items-center gap-3 px-4 py-2 rounded-lg bg-[var(--color-surface)] border border-[var(--color-line)] shadow-md text-sm text-[var(--color-text)]"
        >
          <div className="flex-1">{f.message}</div>
          <button
            onClick={() => dismissFlash(f.id)}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            aria-label={t`Dismiss`}
          >×</button>
        </div>
      ))}
    </div>
  );
}
