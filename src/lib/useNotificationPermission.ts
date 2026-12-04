import { useEffect, useState } from "react";
import { ipc, type PermissionStatus } from "./ipc";

export const notificationsOff = (status: PermissionStatus | null) =>
  status === "denied" || status === "restricted";

/** Whether macOS lets Humla notify. `status` is `null` until read; a failed
 *  read is "unknown". Read again whenever the window comes back, as System
 *  Settings is where a refusal is undone. */
export function useNotificationPermission(active = true) {
  const [status, setStatus] = useState<PermissionStatus | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!active) return;
    let live = true;
    const read = () =>
      ipc.permissionsStatus().then(
        (s) => live && setStatus(s.notifications),
        () => live && setStatus((was) => was ?? "unknown"),
      );
    void read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [active]);

  /** Asks macOS and returns its answer, or `null` when it couldn't be asked. */
  async function ask(): Promise<PermissionStatus | null> {
    setAsking(true);
    try {
      const answer = (await ipc.permissionsRequest("notifications")).notifications;
      setStatus(answer);
      return answer;
    } catch {
      return null;
    } finally {
      setAsking(false);
    }
  }

  function openSettings() {
    void ipc.permissionsOpenSettings("notifications").catch(() => {});
  }

  return {
    status,
    unasked: status === "not_determined",
    off: notificationsOff(status),
    asking,
    ask,
    openSettings,
  };
}
