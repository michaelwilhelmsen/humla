// Reaching this step counts as being offered meeting detection and the
// calendar, so Home has no card for either.
import { useEffect, type ReactNode } from "react";
import { ArrowRight, Bell, CalendarDays, Check, Video, type LucideIcon } from "lucide-react";
import { CalendarAccessButton } from "../../../components/CalendarAccessButton";
import { NotificationAccessButton } from "../../../components/NotificationAccessButton";
import { ipc } from "../../../lib/ipc";
import { markNoticeSeen } from "../../../lib/notices";
import { useSwitch } from "../../../lib/settingsBus";
import { useCalendar } from "../../../lib/useCalendar";
import { useNotificationPermission } from "../../../lib/useNotificationPermission";
import { Toggle } from "../../settings/components/Toggle";
import { Trans, useLingui } from "@lingui/react/macro";
import type { StepContext } from "../types";
import { StepShell } from "../StepShell";

export function MeetingsStep({ ctx }: { ctx: StepContext }) {
  const { t } = useLingui();
  const [detect, setDetect] = useSwitch("auto_detect_meetings", true);
  const [keepsRunning, keepRunning] = useSwitch("close_to_tray");
  const { answer: calendar } = useCalendar(ipc.calendarAccess);
  const notifications = useNotificationPermission();
  const connected = calendar === "granted";

  useEffect(() => {
    void markNoticeSeen("meeting_notice");
    void markNoticeSeen("calendar_notice");
  }, []);

  return (
    <StepShell
      icon={<Video size={26} strokeWidth={1.6} />}
      title={t`Humla can notice your meetings`}
      subtitle={t`Let Humla offer to take notes when you start a meeting. It never starts recording on its own.`}
    >
      <div className="w-full max-w-md flex flex-col gap-3 text-left">
        <Row title={t`Detect meetings`}>
          <Toggle
            label={t`Detect meetings`}
            checked={detect ?? true}
            disabled={detect === null}
            onChange={setDetect}
          />
        </Row>

        {calendar && (
          <Row
            icon={CalendarDays}
            title={t`Calendar`}
            text={t`See your next meetings on Home, with an offer to take notes when they start.`}
          >
            {connected ? (
              <span className="flex h-8 items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
                <Check size={14} strokeWidth={2} aria-hidden className="text-[var(--color-success)]" />
                <Trans>Connected</Trans>
              </span>
            ) : (
              <CalendarAccessButton access={calendar} />
            )}
          </Row>
        )}

        {connected && (
          <Row
            title={t`Keep running in the menu bar`}
            text={t`Closing the window quits Humla, and then it can't offer to take notes.`}
          >
            <Toggle
              label={t`Keep running in the menu bar`}
              checked={keepsRunning ?? false}
              disabled={keepsRunning === null}
              onChange={keepRunning}
            />
          </Row>
        )}

        {(detect || connected) && (notifications.unasked || notifications.off) && (
          <Row
            icon={Bell}
            title={t`Notifications`}
            text={
              notifications.off
                ? t`Notifications are off for Humla, so you won't see the offer.`
                : t`Without notifications, you won't see the offer.`
            }
          >
            <NotificationAccessButton notifications={notifications} />
          </Row>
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

function Row({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  text?: string;
  /** The control. */
  children: ReactNode;
}) {
  return (
    <div
      className={`rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3.5 flex justify-between gap-4 ${text ? "items-start" : "items-center"}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {Icon && <Icon size={16} strokeWidth={1.8} className="shrink-0 text-[var(--color-text-muted)]" />}
          <span className="text-sm font-semibold text-[var(--color-text)]">{title}</span>
        </div>
        {text && <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-muted)]">{text}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
