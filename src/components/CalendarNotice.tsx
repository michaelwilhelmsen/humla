import { useEffect, useState, type ReactNode } from "react";
import { Bell, CalendarDays, PanelTop, type LucideIcon } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc, type PermissionStatus } from "../lib/ipc";
import { markNoticeSeen, showsNotice } from "../lib/notices";
import { useSwitch } from "../lib/settingsBus";
import { useCalendar } from "../lib/useCalendar";
import { useNotificationPermission } from "../lib/useNotificationPermission";
import { CalendarAccessButton } from "./CalendarAccessButton";
import { useHomeCard } from "./HomeCards";
import { NotificationAccessButton } from "./NotificationAccessButton";

// Home's card offering the calendar to an install that didn't meet it in the
// onboarding wizard, then what its notifications need, one question at a time.
export function CalendarNotice() {
  const { t } = useLingui();
  const [due, setDue] = useState<boolean | null>(null);
  const { answer: access, failed } = useCalendar(ipc.calendarAccess, due === true);
  const notifications = useNotificationPermission(due === true);
  const [keepsRunning, keepRunning] = useSwitch("close_to_tray");

  useEffect(() => {
    let live = true;
    void showsNotice("calendar_notice").then((v) => live && setDue(v));
    return () => {
      live = false;
    };
  }, []);

  const question = next(access, notifications.status, keepsRunning);
  const undecided = question === undefined && !failed;
  const shown = useHomeCard("calendar", due && (undecided ? null : !!question));

  // Nothing is left to ask, now or the next time.
  const answered = due && question === null;
  useEffect(() => {
    if (answered) void markNoticeSeen("calendar_notice");
  }, [answered]);

  function close() {
    void markNoticeSeen("calendar_notice");
    setDue(false);
  }

  if (!shown) return null;

  if (question === "calendar") {
    return (
      <Question
        icon={CalendarDays}
        title={t`Connect your calendar`}
        text={t`See your next meetings here, with an offer to take notes when they start.`}
        onClose={close}
      >
        <CalendarAccessButton access="not_determined" primary />
      </Question>
    );
  }
  if (question === "notifications") {
    return (
      <Question
        icon={Bell}
        title={t`Let Humla tell you when a meeting starts`}
        text={
          notifications.off
            ? t`Notifications are off for Humla.`
            : t`You get a notification that offers to take notes.`
        }
        onClose={close}
      >
        <NotificationAccessButton notifications={notifications} primary />
      </Question>
    );
  }
  return (
    <Question
      icon={PanelTop}
      title={t`Keep Humla running in the menu bar`}
      text={t`Closing the window quits Humla, and then it can't offer to take notes.`}
      onClose={close}
    >
      <button type="button" className="nd-btn nd-btn-primary no-drag" onClick={() => keepRunning(true)}>
        <Trans>Keep running</Trans>
      </button>
    </Question>
  );
}

/** What to ask about next: `null` when nothing is left, `undefined` until that
 *  is known. */
function next(
  access: PermissionStatus | null,
  notifications: PermissionStatus | null,
  keepsRunning: boolean | null,
): "calendar" | "notifications" | "menu-bar" | null | undefined {
  if (access === null) return undefined;
  if (access === "not_determined") return "calendar";
  if (access !== "granted") return null;
  if (notifications === null || keepsRunning === null) return undefined;
  if (notifications !== "granted" && notifications !== "unknown") return "notifications";
  return keepsRunning ? null : "menu-bar";
}

function Question({
  icon: Icon,
  title,
  text,
  onClose,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  onClose: () => void;
  /** The button that says yes. */
  children: ReactNode;
}) {
  return (
    <section className="home-offer" aria-labelledby="calendar-notice-heading">
      <h2 id="calendar-notice-heading">
        <Icon size={16} strokeWidth={1.7} className="home-offer-icon" />
        {title}
      </h2>
      <p>{text}</p>
      <div className="home-offer-actions">
        {children}
        <button type="button" className="nd-btn no-drag" onClick={onClose}>
          <Trans>Not now</Trans>
        </button>
      </div>
    </section>
  );
}
