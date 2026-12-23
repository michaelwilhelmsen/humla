import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import vectors from "../../../lib/calendarVectors.json";
import { mockTauri } from "../../../test/tauri";
import { DEFAULTS, type EditableKey } from "../types";
import { CalendarTab } from "./Calendar";

const GRANTED = vectors.settings;

/** Settings' own values are `s`, and what is changed in them comes back. */
function show(handlers: Parameters<typeof mockTauri>[0], s: Partial<Record<EditableKey, string>> = {}) {
  const update = vi.fn(async (_key: EditableKey, _value: string) => {});
  mockTauri(handlers, { events: true });
  render(<CalendarTab s={{ ...DEFAULTS, ...s }} update={update} />);
  return update;
}

const without = (access: string) => ({
  calendar_settings: () => ({ access, accounts: [], silenced: [] }),
});

const listed = () => screen.findByRole("group", { name: "Google" }, { timeout: 2_000 });
const toggle = (name: string) => screen.getByRole("switch", { name });
const isOn = (name: string) => toggle(name).getAttribute("aria-checked") === "true";
const hint = (text: string | RegExp) => screen.getByRole("button", { name: text });

/** `GRANTED` with Work as `on`. */
const withWork = (on: boolean) => ({
  ...GRANTED,
  accounts: GRANTED.accounts.map((account) => ({
    ...account,
    calendars: account.calendars.map((c) => (c.title === "Work" ? { ...c, on } : c)),
  })),
});

describe("Settings → Calendar", () => {
  it("lists the calendars by account, on or off", async () => {
    show({ calendar_settings: () => GRANTED });
    const google = await listed();
    expect(within(google).getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual([
      "Meetings from Google",
      "Team",
      "Work",
    ]);
    expect(within(screen.getByRole("group", { name: "Exchange" })).getAllByRole("switch")).toHaveLength(1);
    expect([isOn("Calendar"), isOn("Work")]).toEqual([true, false]);
    expect(screen.getByText("Connected to the Calendar app on this Mac")).toBeTruthy();
  });

  it("switches one at once, and tells the backend", async () => {
    const asked = vi.fn((_: unknown) => new Promise(() => {}));
    show({ calendar_settings: () => GRANTED, calendar_set_enabled: asked });
    await listed();
    await userEvent.click(toggle("Work"));
    expect(isOn("Work")).toBe(true);
    expect(asked.mock.calls).toEqual([[{ ids: ["1"], enabled: true }]]);
  });

  it("switches a whole account off and on, but for calendars that can't be on", async () => {
    const asked = vi.fn((_: unknown) => new Promise(() => {}));
    show({ calendar_settings: () => GRANTED, calendar_set_enabled: asked });
    await listed();
    const google = ["Meetings from Google", "Team", "Work"];
    expect(google.map(isOn)).toEqual([true, true, false]);
    await userEvent.click(toggle("Meetings from Google"));
    expect(google.map(isOn)).toEqual([false, false, false]);
    await userEvent.click(toggle("Meetings from Google"));
    expect(google.map(isOn)).toEqual([true, true, true]);
    expect(asked.mock.calls).toEqual([
      [{ ids: ["2", "1"], enabled: false }],
      [{ ids: ["2", "1"], enabled: true }],
    ]);
  });

  it("leaves a switch where it was put while it is saved", async () => {
    let stored = false;
    let saved = () => {};
    const read = vi.fn(() => withWork(stored));
    show({
      calendar_settings: read,
      calendar_set_enabled: () =>
        new Promise<null>((done) => {
          saved = () => {
            stored = true;
            done(null);
          };
        }),
    });
    await listed();
    await userEvent.click(toggle("Work"));

    // The calendar changes meanwhile, and is read with the switch as it was.
    const before = read.mock.calls.length;
    await act(() => emit("calendar_changed"));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before), { timeout: 2_000 });
    await act(async () => {});
    expect(isOn("Work")).toBe(true);

    const during = read.mock.calls.length;
    await act(async () => saved());
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(during), { timeout: 2_000 });
    await act(async () => {});
    expect(isOn("Work")).toBe(true);
  });

  it("puts a switch back when it couldn't be stored, and says why", async () => {
    show({
      calendar_settings: () => GRANTED,
      calendar_set_enabled: () => {
        throw "disk is full";
      },
    });
    await listed();
    await userEvent.click(toggle("Work"));
    expect((await screen.findByRole("alert")).textContent).toContain("disk is full");
    await waitFor(() => expect(isOn("Work")).toBe(false), { timeout: 2_000 });
  });

  it("puts back only the switch that wasn't saved when the calendar can't be read after it", async () => {
    let answers = true;
    const read = vi.fn(() => {
      if (!answers) throw "the calendar didn't answer";
      return GRANTED;
    });
    show({
      calendar_settings: read,
      calendar_set_enabled: (args) => {
        if ((args as { ids: string[] }).ids.includes("1")) throw "the calendar didn't answer";
        return null;
      },
    });
    await listed();
    answers = false;
    await userEvent.click(toggle("Team"));
    await userEvent.click(toggle("Work"));
    expect((await screen.findByRole("alert")).textContent).toContain("the calendar didn't answer");

    const before = read.mock.calls.length;
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before), { timeout: 2_000 });
    await act(async () => {});
    expect([isOn("Work"), isOn("Team")]).toEqual([false, false]);
  });

  it("explains what can't be offered", async () => {
    show({ calendar_settings: () => GRANTED });
    await listed();
    // Run for someone else, so it is not the user's to switch on.
    expect(screen.getByText("Hege")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Hege" })).toBeNull();
    expect(hint("Left out, since you manage it for someone else.")).toBeTruthy();
    // Shared without guests: still a switch, since the next event may have them.
    expect(isOn("Team")).toBe(true);
    expect(hint("Its events don't say who is invited, so Humla can't tell which are yours.")).toBeTruthy();
  });

  it("hints that a quiet Microsoft 365 account may have stopped syncing", async () => {
    show({ calendar_settings: () => GRANTED });
    await listed();
    const text = /^Calendar may have stopped syncing this account.* until April 2027\.$/;
    expect(screen.getByRole("group", { name: "Exchange" })).toContainElement(hint(text));
  });

  it("asks for the calendar, and lists it once granted", async () => {
    let access = "not_determined";
    const asked = vi.fn(async (_: unknown) => {
      access = "granted";
      await emit("calendar_changed");
      return {};
    });
    show({
      permissions_request: asked,
      calendar_settings: () => (access === "granted" ? GRANTED : { access, accounts: [], silenced: [] }),
    });
    expect(await screen.findByRole("heading", { name: "Connect your calendar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Connect calendar" }));
    expect(asked).toHaveBeenCalledWith({ kind: "calendar" });
    expect(await listed()).toBeTruthy();
  });

  it.each([
    ["denied", "Humla can't read your calendar"],
    ["restricted", "Humla can't read your calendar"],
    ["write_only", "Humla needs full access to your calendar"],
  ])("leads to System Settings when access is %s", async (access, title) => {
    const opened = vi.fn((_: unknown) => null);
    show({ ...without(access), permissions_open_settings: opened });
    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(opened).toHaveBeenCalledWith({ kind: "calendar" });
  });

  it("says what is missing on an older macOS, with nothing to press", async () => {
    show(without("unsupported"));
    expect(await screen.findByRole("heading", { name: "Calendar needs macOS 14 or later" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says when there are no calendars", async () => {
    show(without("granted"));
    expect(await screen.findByRole("heading", { name: "No calendars yet" })).toBeTruthy();
  });

  it("can try again when the calendars couldn't be read", async () => {
    let answers = false;
    show({
      calendar_settings: () => {
        if (!answers) throw "the calendar didn't answer";
        return GRANTED;
      },
    });
    expect(await screen.findByRole("heading", { name: "Couldn't read your calendars" })).toBeTruthy();
    answers = true;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await listed()).toBeTruthy();
    expect(screen.queryByText("Couldn't read your calendars")).toBeNull();
  });
});

describe("Settings → Calendar: the offer to take notes", () => {
  const offer = () =>
    screen.findByRole("switch", { name: "Offer to take notes when a meeting starts" }, { timeout: 2_000 });
  const turnedOff = () => screen.queryByRole("group", { name: "Turned off for" });
  const granted = { calendar_settings: () => GRANTED };

  it.each([
    ["true", "false"],
    ["false", "true"],
  ])("shows %s, and changes it to %s", async (was, to) => {
    const update = show(granted, { calendar_prompts: was });
    expect((await offer()).getAttribute("aria-checked")).toBe(was);
    await userEvent.click(await offer());
    expect(update.mock.calls).toEqual([["calendar_prompts", to]]);
  });

  it("lists the series it is turned off for, and turns one back on", async () => {
    const asked = vi.fn((_: unknown) => new Promise(() => {}));
    show({ ...granted, calendar_unsilence: asked });
    await offer();
    const series = () => within(turnedOff()!).getAllByRole("listitem").map((li) => li.textContent);
    expect(series()).toEqual(["Stand-upTurn on", "Weekly syncTurn on"]);
    await userEvent.click(screen.getByRole("button", { name: "Turn on for Stand-up" }));
    expect(asked.mock.calls).toEqual([[{ id: "standup" }]]);
    expect(series()).toEqual(["Weekly syncTurn on"]);
  });

  it("lists a series again and says why when it couldn't be turned on", async () => {
    show({ ...granted, calendar_unsilence: () => Promise.reject("disk is full") });
    await offer();
    await userEvent.click(screen.getByRole("button", { name: "Turn on for Stand-up" }));
    expect((await screen.findByRole("alert")).textContent).toContain("disk is full");
    expect(screen.getByRole("button", { name: "Turn on for Stand-up" })).toBeTruthy();
  });

  it("lists no series while it is off for all of them", async () => {
    show(granted, { calendar_prompts: "false" });
    await offer();
    expect(turnedOff()).toBeNull();
  });

  it.each([
    ["denied", "Notifications are off for Humla, so you won't see the offer.", "Open System Settings"],
    ["not_determined", "Without notifications, you won't see the offer.", "Allow notifications"],
  ])("says so and helps when notifications are %s", async (notifications, text, button) => {
    show({ ...granted, notifications_status: () => notifications });
    expect(await screen.findByRole("button", { name: button }, { timeout: 2_000 })).toBeTruthy();
    expect(hint(text)).toBeTruthy();
  });

  it("says nothing about notifications while it is off", async () => {
    show({ ...granted, notifications_status: () => "denied" }, { calendar_prompts: "false" });
    await offer();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Open System Settings" })).toBeNull();
  });
});
