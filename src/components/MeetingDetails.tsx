import { useCallback, useState } from "react";
import { Check, ClipboardList, Copy } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc, type CalendarMeeting, type Invitee } from "../lib/ipc";
import { intlLocale } from "../lib/locale";
import { meetingWhen } from "../lib/meetingTime";
import { useCalendar } from "../lib/useCalendar";
import { CalendarAccessButton } from "./CalendarAccessButton";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/Popover";
import "../styles/meetingDetails.css";

/** The meeting a note is for (#298), read from the calendar while the panel is
 *  open and kept nowhere. */
export function MeetingDetails({ noteId, noteTitle }: { noteId: string; noteTitle: string }) {
  const { t } = useLingui();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="nd-meta is-interactive">
          <ClipboardList size={14} strokeWidth={1.7} aria-hidden />
          <span>
            <Trans>Meeting details</Trans>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="meeting-details w-[320px] p-4"
        maxHeight={480}
        aria-label={t`Meeting details`}
      >
        <Details noteId={noteId} noteTitle={noteTitle} />
      </PopoverContent>
    </Popover>
  );
}

function Details({ noteId, noteTitle }: { noteId: string; noteTitle: string }) {
  const read = useCallback(() => ipc.calendarNoteMeeting(noteId), [noteId]);
  const { answer, failed, ask } = useCalendar(read);

  if (answer?.state === "found") return <Meeting meeting={answer.meeting} noteTitle={noteTitle} />;
  if (answer?.state === "missing") {
    return (
      <p>
        <Trans>Humla can't find this meeting in Calendar.</Trans>
      </p>
    );
  }
  if (answer) {
    return (
      <div className="meeting-details-unread">
        <p>
          <Trans>Humla can't read your calendar</Trans>
        </p>
        <CalendarAccessButton access={answer.access} />
      </div>
    );
  }
  if (failed) {
    return (
      <div className="meeting-details-unread">
        <p>
          <Trans>Couldn't read your calendars</Trans>
        </p>
        <button type="button" className="nd-btn" onClick={ask}>
          <Trans>Try again</Trans>
        </button>
      </div>
    );
  }
  return (
    <p className="meeting-details-wait">
      <Trans>Reading your calendar…</Trans>
    </p>
  );
}

function Meeting({ meeting, noteTitle }: { meeting: CalendarMeeting; noteTitle: string }) {
  return (
    <>
      {meeting.title && meeting.title !== noteTitle.trim() && <h2>{meeting.title}</h2>}
      <p className="meeting-details-when">
        {meeting.cancelled && (
          <strong>
            <Trans context="meeting">Cancelled</Trans>
          </strong>
        )}
        {meetingWhen(meeting.startsAt, meeting.endsAt, Date.now())}
      </p>
      {meeting.link && <CallLink link={meeting.link} />}
      {meeting.people.length > 0 && <People people={meeting.people} />}
      {meeting.agenda && (
        <section>
          <h3>
            <Trans>Agenda</Trans>
          </h3>
          <p className="meeting-details-agenda">{meeting.agenda}</p>
        </section>
      )}
    </>
  );
}

function CallLink({ link }: { link: string }) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  const name = copied ? t`Call link copied` : t`Copy call link`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      console.warn("[calendar] clipboard write failed:", e);
    }
  }

  return (
    <div className="meeting-details-link">
      <span title={link}>{link.replace(/^https?:\/\//i, "")}</span>
      <button type="button" title={name} aria-label={name} onClick={() => void copy()}>
        {copied ? <Check size={14} strokeWidth={1.7} /> : <Copy size={14} strokeWidth={1.7} />}
      </button>
    </div>
  );
}

/** How many are listed before the rest is asked for, where that hides more
 *  than a couple. */
const FIRST = 6;

function People({ people }: { people: Invitee[] }) {
  const [all, setAll] = useState(false);
  const count = people.length;
  const listed = all || count <= FIRST + 2 ? count : FIRST;
  return (
    <section>
      <h3>
        <Trans>Invitees</Trans>
      </h3>
      <ul>
        {inOrder(people)
          .slice(0, listed)
          .map((person, i) => (
            <li key={i}>
              <span title={person.address || undefined}>{called(person)}</span>
              {person.organizer ? (
                <small>
                  <Trans>Organizer</Trans>
                </small>
              ) : (
                person.declined && (
                  <small>
                    <Trans context="invitation">Declined</Trans>
                  </small>
                )
              )}
            </li>
          ))}
      </ul>
      {listed < count && (
        <button type="button" className="meeting-details-more" onClick={() => setAll(true)}>
          <Trans>Show all {count}</Trans>
        </button>
      )}
    </section>
  );
}

const called = (person: Invitee) => person.name || person.address;

/** The organizer first and those who said no last, by name in between. */
function inOrder(people: Invitee[]): Invitee[] {
  const place = (person: Invitee) => (person.organizer ? 0 : person.declined ? 2 : 1);
  return [...people].sort(
    (a, b) => place(a) - place(b) || called(a).localeCompare(called(b), intlLocale()),
  );
}
