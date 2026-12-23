import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "../lib/cn";
import { ipc, type PermissionStatus } from "../lib/ipc";

/** The way to full access. macOS asks once; after that only System Settings
 *  can change the answer. */
export function CalendarAccessButton({
  access,
  primary = false,
}: {
  access: PermissionStatus;
  primary?: boolean;
}) {
  const { t } = useLingui();
  const [asking, setAsking] = useState(false);
  const className = cn("nd-btn no-drag", primary && "nd-btn-primary");

  async function connect() {
    setAsking(true);
    // What the user answers arrives as `calendar_changed`.
    await ipc.permissionsRequest("calendar").catch(() => {});
    setAsking(false);
  }

  if (access === "not_determined") {
    return (
      <button
        type="button"
        className={className}
        disabled={asking}
        onClick={() => void connect()}
      >
        {asking ? t`Waiting for macOS…` : t`Connect calendar`}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={className}
      onClick={() => void ipc.permissionsOpenSettings("calendar").catch(() => {})}
    >
      <Trans>Open System Settings</Trans>
    </button>
  );
}
