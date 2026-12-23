import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import vectors from "../lib/calendarVectors.json";
import { mockTauri } from "../test/tauri";
import { UpNext } from "./UpNext";

const [OFF, BLOCKED, MEETINGS] = vectors.upNext;
const SYNC = MEETINGS.meetings![0];
const HOUR = 3_600_000;

type Handlers = Parameters<typeof mockTauri>[0];

function NotePage() {
  return <p>note {useParams().id}</p>;
}

function show(handlers: Handlers) {
  mockTauri(handlers, { events: true });
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<UpNext />} />
        <Route path="/note/:id" element={<NotePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The button for a meeting, by when it is. */
const meeting = (title: string, when: RegExp) =>
  screen.findByRole("button", { name: `Open note for ${title}`, description: when });

/** Lets everything already asked for be answered. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

describe("Up next", () => {
  // An hour before the meeting; only the date is faked, so timers run.
  beforeEach(() => void vi.useFakeTimers({ now: SYNC.startsAt - HOUR, toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("shows nothing until Humla has been let into the calendar", async () => {
    const asked = vi.fn(() => OFF);
    show({ calendar_up_next: asked });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("lists the meetings with when they are, each day once", async () => {
    const at = (title: string, days: number) => ({
      keys: [title],
      title,
      startsAt: SYNC.startsAt + days * 24 * HOUR,
      endsAt: SYNC.endsAt + days * 24 * HOUR,
    });
    const meetings = [SYNC, at("Planning", 1), at("Interview", 1)];
    show({ calendar_up_next: () => ({ state: "meetings", meetings }) });
    expect(await screen.findByRole("heading", { name: "Up next" })).toBeTruthy();
    expect(await meeting("Weekly sync", /^Today .*:\d\d–\d\d:\d\d$/)).toBeTruthy();
    expect(await meeting("Planning", /^Tomorrow /)).toBeTruthy();
    expect(await meeting("Interview", /^Tomorrow /)).toBeTruthy();
    expect(screen.getAllByText("Tomorrow")).toHaveLength(1);
  });

  it("says which one is on now", async () => {
    vi.setSystemTime(SYNC.startsAt + 60_000);
    show({ calendar_up_next: () => MEETINGS });
    expect(await meeting("Weekly sync", /Now · /)).toBeTruthy();
  });

  it("opens the meeting's note", async () => {
    const asked = vi.fn((_: unknown) => ({ id: "n1" }));
    show({ calendar_up_next: () => MEETINGS, calendar_open_note: asked });
    await userEvent.click(await screen.findByRole("button", { name: "Open note for Weekly sync" }));
    expect(await screen.findByText("note n1")).toBeTruthy();
    expect(asked.mock.calls).toEqual([
      [{ keys: ["invitation", "copy"], startsAt: SYNC.startsAt, title: "Weekly sync" }],
    ]);
  });

  it("says why a note couldn't be opened", async () => {
    show({
      calendar_up_next: () => MEETINGS,
      calendar_open_note: () => {
        throw "database is locked";
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: /^Open note/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("database is locked");
  });

  it("has a name for a meeting without one, and leaves naming the note to the backend", async () => {
    const asked = vi.fn((_: unknown) => ({ id: "n1" }));
    show({
      calendar_up_next: () => ({ state: "meetings", meetings: [{ ...SYNC, title: "" }] }),
      calendar_open_note: asked,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Open note for Untitled meeting" }));
    expect(asked.mock.calls[0][0]).toMatchObject({ title: "" });
  });

  it("says so when there is nothing on the calendar", async () => {
    show({ calendar_up_next: () => ({ state: "meetings", meetings: [] }) });
    expect(await screen.findByText("No meetings in the next 7 days.")).toBeTruthy();
  });

  it("reads again when the calendar changes and when the window comes back", async () => {
    let title = "Weekly sync";
    show({ calendar_up_next: () => ({ state: "meetings", meetings: [{ ...SYNC, title }] }) });
    await screen.findByText("Weekly sync");
    title = "Moved sync";
    await act(() => emit("calendar_changed"));
    expect(await screen.findByText("Moved sync", undefined, { timeout: 2_000 })).toBeTruthy();
    title = "Renamed sync";
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Renamed sync", undefined, { timeout: 2_000 })).toBeTruthy();
  });

  it("keeps the list when the calendar doesn't answer", async () => {
    let answers = true;
    const asked = vi.fn(() => {
      if (!answers) throw "the calendar didn't answer";
      return MEETINGS;
    });
    show({ calendar_up_next: asked });
    await screen.findByText("Weekly sync");
    answers = false;
    await act(() => emit("calendar_changed"));
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2), { timeout: 2_000 });
    await settle();
    expect(screen.getByText("Weekly sync")).toBeTruthy();
  });
});

describe("Up next, once the calendar can't be read", () => {
  it("can be connected again when macOS will ask", async () => {
    let access = "not_determined";
    const asked = vi.fn(async (_: unknown) => {
      access = "granted";
      await emit("calendar_changed");
      return {};
    });
    show({
      calendar_up_next: () =>
        access === "granted" ? { state: "meetings", meetings: [] } : { state: "blocked", access },
      permissions_request: asked,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Connect calendar" }));
    expect(asked).toHaveBeenCalledWith({ kind: "calendar" });
    expect(await screen.findByRole("heading", { name: "Up next" }, { timeout: 2_000 })).toBeTruthy();
  });

  it("says so, and leads to System Settings", async () => {
    const opened = vi.fn((_: unknown) => null);
    show({ calendar_up_next: () => BLOCKED, permissions_open_settings: opened });
    expect(await screen.findByRole("heading", { name: "Humla can't read your calendar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(opened).toHaveBeenCalledWith({ kind: "calendar" });
  });

  it("can be hidden", async () => {
    const written: unknown[] = [];
    show({
      calendar_up_next: () => (written.length ? OFF : BLOCKED),
      settings_set: (args) => {
        written.push(args);
        return null;
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Hide" }));
    expect(written).toEqual([{ key: "calendar_connected", value: "false" }]);
    await waitFor(() => expect(screen.queryByRole("heading")).toBeNull(), { timeout: 2_000 });
  });
});

describe("Up next as time passes", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Shows `answer`, and counts how often it is asked for. */
  async function counted(answer: (typeof vectors.upNext)[number]) {
    vi.useFakeTimers({ now: SYNC.startsAt - HOUR, shouldAdvanceTime: true });
    const asked = vi.fn(() => answer);
    show({ calendar_up_next: asked });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(asked).toHaveBeenCalledTimes(1);
    return asked;
  }

  it("reads less and less often while an account syncs", async () => {
    const asked = await counted(MEETINGS);
    for (let i = 0; i < 100; i++) {
      await act(async () => {
        await emit("calendar_changed");
        await vi.advanceTimersByTimeAsync(100);
      });
    }
    expect(asked.mock.calls.length).toBeGreaterThan(3);
    expect(asked.mock.calls.length).toBeLessThan(9);
  });

  it("doesn't read on the minute without a list to keep up to date", async () => {
    const asked = await counted(OFF);
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("leaves the calendar alone while nobody can see the window", async () => {
    const asked = await counted(MEETINGS);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => {
      await emit("calendar_changed");
      await vi.advanceTimersByTimeAsync(180_000);
    });
    expect(asked).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("reads again on the minute, when meetings start and end", async () => {
    vi.useFakeTimers({ now: SYNC.startsAt - 20_000, shouldAdvanceTime: true });
    show({ calendar_up_next: () => MEETINGS });
    const row = await screen.findByRole("button", { name: "Open note for Weekly sync" });
    expect(row.textContent).not.toContain("Now");
    await act(() => vi.advanceTimersByTimeAsync(20_500));
    expect(row.textContent).toContain("Now · ");
  });

  it("drops a meeting that has ended, even if the calendar has stopped answering", async () => {
    vi.useFakeTimers({ now: SYNC.endsAt - 20_000, shouldAdvanceTime: true });
    let answers = true;
    show({
      calendar_up_next: () => {
        if (!answers) throw "the calendar didn't answer";
        return MEETINGS;
      },
    });
    await screen.findByText("Weekly sync");
    answers = false;
    await act(() => vi.advanceTimersByTimeAsync(20_500));
    expect(screen.queryByText("Weekly sync")).toBeNull();
  });
});
