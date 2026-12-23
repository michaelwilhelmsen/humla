import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "../lib/cn";
import type { useNotificationPermission } from "../lib/useNotificationPermission";

/** The way to macOS's yes. macOS asks once; after that only System Settings
 *  can change the answer. */
export function NotificationAccessButton({
  notifications: { unasked, asking, ask, openSettings },
  primary = false,
}: {
  notifications: ReturnType<typeof useNotificationPermission>;
  primary?: boolean;
}) {
  const { t } = useLingui();
  const className = cn("nd-btn no-drag", primary && "nd-btn-primary");
  if (unasked) {
    return (
      <button type="button" className={className} disabled={asking} onClick={() => void ask()}>
        {asking ? t`Waiting for macOS…` : t`Allow notifications`}
      </button>
    );
  }
  return (
    <button type="button" className={className} onClick={openSettings}>
      <Trans>Open System Settings</Trans>
    </button>
  );
}
