import { afterEach, describe, expect, it } from "vitest";
import { activateLocale } from "./locale";
import { byDay, dayDate, dayName, meetingHours, meetingWhen } from "./meetingTime";

const at = (day: number, hours: number, minutes = 0) => new Date(2027, 6, day, hours, minutes).getTime();

describe("when a meeting is", () => {
  afterEach(() => activateLocale("en"));

  it("goes under its day, in the order it came", () => {
    const meetings = [at(12, 9, 30), at(12, 14), at(13, 0, 30), at(15, 9)].map((startsAt) => ({ startsAt }));
    const [a, b, c, d] = meetings;
    expect(byDay(meetings, at(12, 10))).toEqual([
      { day: at(12, 0), meetings: [a, b] },
      { day: at(13, 0), meetings: [c] },
      { day: at(15, 0), meetings: [d] },
    ]);
    expect(byDay([], at(12, 10))).toEqual([]);
  });

  it("is today while it is on, whichever day it started", () => {
    const overnight = { startsAt: at(11, 23, 30) };
    const morning = { startsAt: at(12, 9) };
    expect(byDay([overnight, morning], at(12, 0, 15))).toEqual([
      { day: at(12, 0), meetings: [overnight, morning] },
    ]);
  });

  it("calls a day by its name, and gives its date", () => {
    const now = at(12, 23, 30);
    expect(dayName(at(12, 0), now)).toBe("Today");
    expect(dayName(at(13, 0), now)).toBe("Tomorrow");
    expect(dayName(at(15, 0), now)).toBe("Thursday");
    // A week from now, on the same weekday as today.
    expect(dayName(at(19, 0), now)).toBe("Monday");
    expect(dayDate(at(19, 0))).toBe("Jul 19");
  });

  it("gives its hours on the 24-hour clock", () => {
    expect(meetingHours(at(12, 9), at(12, 13, 45))).toBe("09:00–13:45");
    expect(meetingHours(at(12, 23, 30), at(13, 0))).toBe("23:30–00:00");
  });

  it("follows the interface language", () => {
    activateLocale("nb");
    expect(dayName(at(13, 0), at(12, 10))).toBe("I morgen");
    expect(dayName(at(15, 0), at(12, 10))).toBe("torsdag");
    expect(dayDate(at(15, 0))).toBe("15. juli");
  });

  it("is given in full, with the year or a second day only where it takes one", () => {
    const when = (startsAt: number, endsAt: number, now = startsAt) =>
      meetingWhen(startsAt, endsAt, now).replace(/\s/g, " ");
    activateLocale("nb");
    expect(when(at(12, 9), at(12, 9, 30))).toBe("mandag 12. juli · 09:00–09:30");
    expect(when(at(12, 22), at(13, 0))).toBe("mandag 12. juli · 22:00–00:00");
    expect(when(at(12, 22), at(13, 2))).toBe("mandag 12. juli 22:00 – tirsdag 13. juli 02:00");
    const nextYear = new Date(2028, 0, 3).getTime();
    expect(when(at(12, 9), at(12, 9, 30), nextYear)).toBe("mandag 12. juli 2027 · 09:00–09:30");
    activateLocale("zh-Hans");
    expect(when(at(12, 9), at(12, 9, 30))).toBe("7月12日星期一 · 09:00–09:30");
  });
});
