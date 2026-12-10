// Reaching this step counts as seeing the explanation of meeting detection, so
// Home doesn't explain it again.
import { useEffect, useState } from "react";
import { ArrowRight, Bell, Video } from "lucide-react";
import { ipc } from "../../../lib/ipc";
import { markMeetingNoticeSeen } from "../../../lib/meetingDetection";
import { writeSetting } from "../../../lib/settingsBus";
import { useNotificationPermission } from "../../../lib/useNotificationPermission";
import { Toggle } from "../../settings/components/Toggle";
import { Trans, useLingui } from "@lingui/react/macro";
import type { StepContext } from "../types";
import { StepShell } from "../StepShell";

const ROW =
  "rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3.5";

export function MeetingsStep({ ctx }: { ctx: StepContext }) {
  const { t } = useLingui();
  const [detect, setDetect] = useState<boolean | null>(null);
  const notifications = useNotificationPermission();

  useEffect(() => {
    void markMeetingNoticeSeen();
    let live = true;
    ipc.getSetting("auto_detect_meetings").then(
      (v) => live && setDetect(v !== "false"),
      () => live && setDetect(true),
    );
    return () => {
      live = false;
    };
  }, []);

  function change(on: boolean) {
    setDetect(on);
    void writeSetting("auto_detect_meetings", on ? "true" : "false").catch(() => {});
  }

  return (
    <StepShell
      icon={<Video size={26} strokeWidth={1.6} />}
      title={t`Humla can notice your meetings`}
      subtitle={t`Let Humla offer to take notes when you start a meeting. It never starts recording on its own.`}
    >
      <div className="w-full max-w-md flex flex-col gap-3 text-left">
        <div className={`${ROW} flex items-center justify-between gap-4`}>
          <span className="text-sm font-semibold text-[var(--color-text)]"><Trans>Detect meetings</Trans></span>
          <Toggle
            label={t`Detect meetings`}
            checked={detect ?? true}
            disabled={detect === null}
            onChange={change}
          />
        </div>

        {detect && (notifications.unasked || notifications.off) && (
          <div className={`${ROW} flex items-start justify-between gap-4`}>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Bell size={16} strokeWidth={1.8} className="shrink-0 text-[var(--color-text-muted)]" />
                <span className="text-sm font-semibold text-[var(--color-text)]"><Trans>Notifications</Trans></span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
                {notifications.off
                  ? t`Notifications are off for Humla, so you won't see the offer.`
                  : t`Without notifications, you won't see the offer.`}
              </p>
            </div>
            <div className="shrink-0">
              {notifications.unasked ? (
                <button
                  type="button"
                  className="nd-btn"
                  disabled={notifications.asking}
                  onClick={() => void notifications.ask()}
                >
                  {notifications.asking ? t`Waiting for macOS…` : t`Allow notifications`}
                </button>
              ) : (
                <button type="button" className="nd-btn" onClick={notifications.openSettings}>
                  <Trans>Open System Settings</Trans>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="mt-8">
        <button type="button" className="nd-btn nd-btn-primary" onClick={ctx.goNext}>
          <Trans>Continue</Trans>
          <ArrowRight size={15} strokeWidth={2} />
        </button>
      </div>
    </StepShell>
  );
}
