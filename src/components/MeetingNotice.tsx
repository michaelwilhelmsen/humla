import { useEffect, useState } from "react";
import { Video } from "lucide-react";
import { markMeetingNoticeSeen, showsMeetingNotice } from "../lib/meetingDetection";
import { writeSetting } from "../lib/settingsBus";
import { notificationsOff, useNotificationPermission } from "../lib/useNotificationPermission";

// Home's card explaining meeting detection to an install that didn't meet it
// in the onboarding wizard.
export function MeetingNotice() {
  const [due, setDue] = useState(false);
  const [closed, setClosed] = useState(false);
  const notifications = useNotificationPermission(due);

  useEffect(() => {
    let live = true;
    void showsMeetingNotice().then((v) => live && setDue(v));
    return () => {
      live = false;
    };
  }, []);

  function close() {
    void markMeetingNoticeSeen();
    setClosed(true);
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
      void markMeetingNoticeSeen();
    } else {
      close();
    }
  }

  if (!due || closed || notifications.status === null) return null;

  return (
    <section className="home-offer" aria-labelledby="meeting-notice-heading">
      <h2 id="meeting-notice-heading">
        <Video size={16} strokeWidth={1.7} className="home-offer-icon" />
        Humla now notices meetings
      </h2>
      <p>It offers to take notes when you start a meeting, and never records on its own.</p>
      {notifications.off && (
        <p className="home-offer-meta">
          Notifications are off for Humla, so you won't see the offer.{" "}
          <button
            type="button"
            className="no-drag underline underline-offset-2 hover:text-[var(--color-text)] transition-colors"
            onClick={notifications.openSettings}
          >
            Open System Settings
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
            {notifications.asking ? "Waiting for macOS…" : "Allow notifications"}
          </button>
        ) : (
          <button type="button" className="nd-btn nd-btn-primary no-drag" onClick={close}>
            Got it
          </button>
        )}
        <button
          type="button"
          className="nd-btn no-drag"
          disabled={notifications.asking}
          onClick={turnOff}
        >
          Turn off
        </button>
      </div>
    </section>
  );
}
