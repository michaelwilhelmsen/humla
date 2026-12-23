import { useEffect, useState } from "react";
import { Video } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { markNoticeSeen, showsNotice } from "../lib/notices";
import { writeSetting } from "../lib/settingsBus";
import { notificationsOff, useNotificationPermission } from "../lib/useNotificationPermission";
import { useHomeCard } from "./HomeCards";

// Home's card explaining meeting detection to an install that didn't meet it
// in the onboarding wizard.
export function MeetingNotice() {
  const { t } = useLingui();
  const [due, setDue] = useState<boolean | null>(null);
  const notifications = useNotificationPermission(due === true);
  const shown = useHomeCard("meetings", due && notifications.status === null ? null : due);

  useEffect(() => {
    let live = true;
    void showsNotice("meeting_notice").then((v) => live && setDue(v));
    return () => {
      live = false;
    };
  }, []);

  function close() {
    void markNoticeSeen("meeting_notice");
    setDue(false);
  }

  function turnOff() {
    void writeSetting("auto_detect_meetings", "false").catch(() => {});
    close();
  }

  // Meeting prompts never ask macOS for permission themselves, so the card asks.
  async function allow() {
    const answer = await notifications.ask();
    if (answer === null) return;
    if (notificationsOff(answer)) {
      void markNoticeSeen("meeting_notice");
    } else {
      close();
    }
  }

  if (!shown) return null;

  return (
    <section className="home-offer" aria-labelledby="meeting-notice-heading">
      <h2 id="meeting-notice-heading">
        <Video size={16} strokeWidth={1.7} className="home-offer-icon" />
        <Trans>Humla now notices meetings</Trans>
      </h2>
      <p>
        <Trans>It offers to take notes when you start a meeting, and never records on its own.</Trans>
      </p>
      {notifications.off && (
        <p className="home-offer-meta">
          <Trans>Notifications are off for Humla, so you won't see the offer.</Trans>{" "}
          <button
            type="button"
            className="no-drag underline underline-offset-2 hover:text-[var(--color-text)] transition-colors"
            onClick={notifications.openSettings}
          >
            <Trans>Open System Settings</Trans>
          </button>
        </p>
      )}
      <div className="home-offer-actions">
        {notifications.unasked ? (
          <button
            type="button"
            className="nd-btn nd-btn-primary no-drag"
            disabled={notifications.asking}
            onClick={() => void allow()}
          >
            {notifications.asking ? t`Waiting for macOS…` : t`Allow notifications`}
          </button>
        ) : (
          <button type="button" className="nd-btn nd-btn-primary no-drag" onClick={close}>
            <Trans>Got it</Trans>
          </button>
        )}
        <button
          type="button"
          className="nd-btn no-drag"
          disabled={notifications.asking}
          onClick={turnOff}
        >
          <Trans>Turn off</Trans>
        </button>
      </div>
    </section>
  );
}
