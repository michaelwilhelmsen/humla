import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc, type PermissionStatus } from "../lib/ipc";

/** The way to full access. macOS asks once; after that only System Settings
 *  can change the answer. */
export function CalendarAccessButton({ access }: { access: PermissionStatus }) {
  const { t } = useLingui();
  const [asking, setAsking] = useState(false);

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
        className="nd-btn nd-btn-primary no-drag"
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
      className="nd-btn nd-btn-primary no-drag"
      onClick={() => void ipc.permissionsOpenSettings("calendar").catch(() => {})}
    >
      <Trans>Open System Settings</Trans>
    </button>
  );
}
