// When a meeting on the calendar is, in the viewer's local time.
import { t } from "@lingui/core/macro";
import { intlLocale } from "./locale";

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** The meetings under the local midnight of their day, in the order they came.
 *  One that is on is under today, whichever day it started. */
export function byDay<M extends { startsAt: number }>(meetings: M[], now: number) {
  const days: { day: number; meetings: M[] }[] = [];
  for (const meeting of meetings) {
    const day = midnight(Math.max(meeting.startsAt, now));
    const last = days.at(-1);
    if (last?.day === day) last.meetings.push(meeting);
    else days.push({ day, meetings: [meeting] });
  }
  return days;
}

/** What to call a day, given as its midnight. */
export function dayName(day: number, now: number): string {
  const ahead = Math.round((day - midnight(now)) / 86_400_000);
  if (ahead === 0) return t`Today`;
  if (ahead === 1) return t`Tomorrow`;
  return new Date(day).toLocaleDateString(intlLocale(), { weekday: "long" });
}

export function dayDate(day: number): string {
  return new Date(day).toLocaleDateString(intlLocale(), { day: "numeric", month: "short" });
}

export function meetingHours(startsAt: number, endsAt: number): string {
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(intlLocale(), {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  return `${time(startsAt)}–${time(endsAt)}`;
}
