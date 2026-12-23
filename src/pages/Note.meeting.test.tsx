import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import { renderApp } from "../test/app";
import { makeNote } from "../test/fixtures";
import { mockLayoutBox } from "../test/layout";
import vectors from "../lib/calendarVectors.json";
import type { Invitee, NoteMeeting } from "../lib/ipc";

// What a meeting's note has that others don't: its details from the calendar,
// and the invited as names for the speakers (#298).

beforeAll(() => mockLayoutBox());

const FOUND = vectors.noteMeeting[0] as Extract<NoteMeeting, { state: "found" }>;

function open(handlers: Record<string, (args: unknown) => unknown> = {}) {
  const note = makeNote({
    id: "n1",
    title: "Weekly sync",
    transcript: "Speaker 1: Shall we start?\nSpeaker 2: Yes",
  });
  renderApp(
    "/note/n1",
    { notes_list: () => [note], notes_get: () => note, note_timeline: () => [], ...handlers },
    { events: true },
  );
  return screen.findByPlaceholderText("New note");
}

const details = () => screen.queryByRole("button", { name: "Meeting details" });

describe("a meeting's note", () => {
  it("offers its details, and other notes don't", async () => {
    const asked = vi.fn((_: unknown) => false);
    await open({ calendar_has_meeting: asked });
    await waitFor(() => expect(asked).toHaveBeenCalledWith({ noteId: "n1" }));
    expect(details()).toBeNull();
  });

  it("gets them while it is open, and doesn't ask again after that", async () => {
    let tied = false;
    const asked = vi.fn(() => tied);
    await open({ calendar_has_meeting: asked });
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    tied = true;
    await act(() => emit("notes_changed"));
    await waitFor(() => expect(details()).toBeTruthy());
    await act(() => emit("notes_changed"));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("offers the invited as names, but not who declined or has only an address", async () => {
    const person = (name: string, declined = false): Invitee => ({
      name,
      address: "someone@example.com",
      organizer: false,
      declined,
    });
    const people = [person("Kari Hansen"), person(""), person("Ola Nordmann", true), person("Anne Berg")];
    const read = vi.fn(() => ({ ...FOUND, meeting: { ...FOUND.meeting, people } }));
    await open({ calendar_has_meeting: () => true, calendar_note_meeting: read });
    await userEvent.click(await screen.findByRole("button", { name: /transcript/i }));
    await userEvent.click(await screen.findByRole("button", { name: /^Speaker 1$/ }));
    await waitFor(() =>
      expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-label"))).toEqual([
        "Anne Berg",
        "Kari Hansen",
        "Speaker 2",
      ]),
    );
    expect(read).toHaveBeenCalledTimes(1);
  });
});
