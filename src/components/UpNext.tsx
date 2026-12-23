import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarOff, ChevronRight } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { failure } from "../lib/commandError";
import { ipc, type PermissionStatus, type UpNextMeeting } from "../lib/ipc";
import { byDay, dayDate, dayName, meetingHours } from "../lib/meetingTime";
import { writeSetting } from "../lib/settingsBus";
import { useCalendar } from "../lib/useCalendar";
import { CalendarAccessButton } from "./CalendarAccessButton";
import "../styles/upNext.css";

// Home's meetings from the user's calendar (#298): the one that is on, until it
// ends, and the next ones.
export function UpNext() {
  const { answer, ask } = useCalendar(ipc.calendarUpNext);
  const listing = answer?.state === "meetings";

  // Meetings start and end on the minute.
  useEffect(() => {
    if (!listing) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      timer = setTimeout(() => {
        if (!document.hidden) ask();
        wait();
      }, 60_000 - (Date.now() % 60_000));
    };
    wait();
    return () => clearTimeout(timer);
  }, [ask, listing]);

  if (answer?.state === "blocked") return <Blocked access={answer.access} onHidden={ask} />;
  if (answer?.state === "meetings") return <Meetings listed={answer.meetings} />;
  return null;
}

function Meetings({ listed }: { listed: UpNextMeeting[] }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  // A failed read keeps the last answer, and a meeting in it can have ended.
  const meetings = listed.filter((m) => m.endsAt > now);

  async function open(meeting: UpNextMeeting) {
    setError(null);
    try {
      const note = await ipc.calendarOpenNote(meeting);
      navigate(`/note/${note.id}`);
    } catch (e) {
      setError(failure(e).message);
    }
  }

  return (
    <section className="up-next" aria-labelledby="up-next-heading">
      <h2 id="up-next-heading">
        <Trans>Up next</Trans>
      </h2>
      {meetings.length === 0 ? (
        <p>
          <Trans>No meetings in the next 7 days.</Trans>
        </p>
      ) : (
        <ol>
          {byDay(meetings, now).map(({ day, meetings: onDay }) => (
            <li key={day}>
              <div id={`up-next-${day}`} className="up-next-day">
                <strong>{dayName(day, now)}</strong> <span>{dayDate(day)}</span>
              </div>
              <ul>
                {onDay.map((meeting) => (
                  <li key={meeting.keys[0]}>
                    <Meeting
                      meeting={meeting}
                      onNow={meeting.startsAt <= now}
                      first={meeting === meetings[0]}
                      dayId={`up-next-${day}`}
                      onOpen={() => void open(meeting)}
                    />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p role="alert" className="up-next-error">
          {error}
        </p>
      )}
    </section>
  );
}

function Meeting({
  meeting,
  onNow,
  first,
  dayId,
  onOpen,
}: {
  meeting: UpNextMeeting;
  onNow: boolean;
  first: boolean;
  dayId: string;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const hoursId = useId();
  const title = meeting.title.trim() || t`Untitled meeting`;
  return (
    <button
      type="button"
      className={`up-next-meeting no-drag${onNow ? " is-on" : ""}`}
      aria-label={t`Open note for ${title}`}
      aria-describedby={`${dayId} ${hoursId}`}
      onClick={onOpen}
    >
      <span className="up-next-copy">
        <span className="up-next-title">{title}</span>
        <span id={hoursId} className="up-next-hours">
          {onNow && (
            <>
              <strong>{t({ message: "Now", comment: "A meeting that is on" })}</strong>
              {" · "}
            </>
          )}
          {meetingHours(meeting.startsAt, meeting.endsAt)}
        </span>
      </span>
      {onNow || first ? (
        <span className="nd-btn">
          <Trans>Open note</Trans>
        </span>
      ) : (
        <ChevronRight size={16} strokeWidth={1.7} aria-hidden />
      )}
    </button>
  );
}

function Blocked({ access, onHidden }: { access: PermissionStatus; onHidden: () => void }) {
  async function hide() {
    await writeSetting("calendar_connected", "false").catch(() => {});
    onHidden();
  }

  return (
    <section className="home-offer" aria-labelledby="up-next-heading">
      <h2 id="up-next-heading">
        <CalendarOff size={16} strokeWidth={1.7} className="home-offer-icon" />
        <Trans>Humla can't read your calendar</Trans>
      </h2>
      <p>
        {access === "not_determined" ? (
          <Trans>Connect it again to see your meetings here.</Trans>
        ) : (
          <Trans>Give it full access in System Settings to see your meetings here.</Trans>
        )}
      </p>
      <div className="home-offer-actions">
        <CalendarAccessButton access={access} primary />
        <button type="button" className="nd-btn no-drag" onClick={() => void hide()}>
          <Trans>Hide</Trans>
        </button>
      </div>
    </section>
  );
}
