import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import vectors from "../lib/calendarVectors.json";
import type { Invitee, NoteMeeting } from "../lib/ipc";
import { mockTauri } from "../test/tauri";
import { MeetingDetails } from "./MeetingDetails";

const [FOUND, MISSING, BLOCKED] = vectors.noteMeeting as NoteMeeting[];
const SYNC = (FOUND as Extract<NoteMeeting, { state: "found" }>).meeting;

const found = (change: Partial<typeof SYNC>): NoteMeeting => ({
  state: "found",
  meeting: { ...SYNC, ...change },
});

type Handlers = Parameters<typeof mockTauri>[0];

function show(handlers: Handlers, noteTitle = "My notes") {
  mockTauri(handlers, { events: true });
  render(<MeetingDetails noteId="n1" noteTitle={noteTitle} />);
}

const chip = () => screen.getByRole("button", { name: "Meeting details" });

/** Opens the panel, and gives it once something is in it. */
async function open(answer: NoteMeeting) {
  show({ calendar_note_meeting: () => answer });
  await userEvent.click(chip());
  return screen.findByRole("dialog", { name: "Meeting details" });
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

describe("Meeting details", () => {
  beforeEach(() => void vi.useFakeTimers({ now: SYNC.startsAt, toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("reads the calendar only while it is open", async () => {
    const asked = vi.fn((_: unknown) => FOUND);
    show({ calendar_note_meeting: asked });
    await act(() => emit("calendar_changed"));
    await settle();
    expect(asked).not.toHaveBeenCalled();

    await userEvent.click(chip());
    expect(await screen.findByRole("heading", { name: "Weekly sync" })).toBeTruthy();
    expect(asked.mock.calls).toEqual([[{ noteId: "n1" }]]);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(() => emit("calendar_changed"));
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("follows the calendar while it is open", async () => {
    let answer = FOUND;
    show({ calendar_note_meeting: () => answer });
    await userEvent.click(chip());
    await screen.findByRole("heading", { name: "Weekly sync" });
    answer = found({ title: "Weekly sync (moved)" });
    await settle();
    await act(() => emit("calendar_changed"));
    await waitFor(
      () => expect(screen.getByRole("heading", { name: "Weekly sync (moved)" })).toBeTruthy(),
      { timeout: 2000 },
    );
  });

  it("shows when it is, who is invited and what it is about", async () => {
    const panel = await open(FOUND);
    expect(await screen.findByText(/^Monday, July 12 · \d\d:\d\d–\d\d:\d\d$/)).toBeTruthy();
    // The organizer first.
    const people = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(people).toEqual(["Kari HansenOrganizer", "Ola Nordmann"]);
    expect(panel.textContent).toContain("1. Budget\n2. Hiring");
  });

  it("copies the whole link to the call", async () => {
    // Brings the clipboard, which jsdom lacks.
    const user = userEvent.setup();
    const link = "https://us06web.zoom.us/j/81234567890?pwd=AbC.1";
    await open(found({ link }));
    expect(await screen.findByText("us06web.zoom.us/j/81234567890?pwd=AbC.1")).toBeTruthy();
    // Humla shows the link and never opens it.
    expect(screen.queryByRole("link")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy call link" }));
    expect(await navigator.clipboard.readText()).toBe(link);
    expect(await screen.findByRole("button", { name: "Call link copied" })).toBeTruthy();
  });

  it("leaves out what the invitation doesn't have", async () => {
    await open(found({ link: null, people: [], agenda: "", title: "" }));
    expect(await screen.findByText(/^Monday, July 12/)).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy call link" })).toBeNull();
  });

  it("doesn't repeat the note's own title", async () => {
    show({ calendar_note_meeting: () => FOUND }, " Weekly sync");
    await userEvent.click(chip());
    expect(await screen.findByText(/^Monday, July 12/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Weekly sync" })).toBeNull();
  });

  it("shows an address for someone without a name, and who isn't coming last", async () => {
    const person = (name: string, more: Partial<Invitee> = {}): Invitee => ({
      name,
      address: `${name || "stian"}@example.com`,
      organizer: false,
      declined: false,
      ...more,
    });
    const people = [person("Åse", { declined: true }), person("Øyvind"), person(""), person("Anne")];
    await open(found({ people }));
    await screen.findByText("Anne");
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Anne",
      "Øyvind",
      "stian@example.com",
      "ÅseDeclined",
    ]);
  });

  it("shows a long list a few at a time", async () => {
    const people = Array.from({ length: 12 }, (_, i) => ({
      name: `Person ${String(i).padStart(2, "0")}`,
      address: "",
      organizer: false,
      declined: false,
    }));
    await open(found({ people }));
    await screen.findByText("Person 00");
    expect(screen.getAllByRole("listitem").length).toBeLessThan(12);
    await userEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
  });

  it("says when it is cancelled", async () => {
    await open(found({ cancelled: true }));
    expect(await screen.findByText("Cancelled")).toBeTruthy();
  });

  it("doesn't take a meeting it can't find for deleted", async () => {
    const panel = await open(MISSING);
    expect(await screen.findByText("Humla can't find this meeting in Calendar.")).toBeTruthy();
    expect(panel.textContent).not.toMatch(/delete|removed/i);
  });

  it("offers a way back when Humla has lost access", async () => {
    await open(BLOCKED);
    expect(await screen.findByText("Humla can't read your calendar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open System Settings" })).toBeTruthy();
  });

  it("offers to try again when the calendar doesn't answer", async () => {
    let answering = false;
    show({
      calendar_note_meeting: () => {
        if (!answering) throw "The calendar isn't answering";
        return FOUND;
      },
    });
    await userEvent.click(chip());
    const again = await screen.findByRole("button", { name: "Try again" });
    answering = true;
    await userEvent.click(again);
    expect(await screen.findByRole("heading", { name: "Weekly sync" }, { timeout: 2000 })).toBeTruthy();
  });
});
