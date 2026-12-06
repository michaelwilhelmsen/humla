import { StrictMode } from "react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import App from "../App";
import { LocationProbe } from "../test/app";
import { makeNote } from "../test/fixtures";
import { fakeHighlights } from "../test/highlights";
import { mockLayoutBox } from "../test/layout";
import { mockTauri } from "../test/tauri";
import type { Note, TimelineEntry } from "../lib/ipc";

// Find in a note: ⌘F, and a note opened from search results.

beforeAll(() => mockLayoutBox());
beforeEach(() => localStorage.clear());

// Long enough that the transcript reader only draws its first rows, with the
// one mention of Nordvik far below them.
const transcript = Array.from({ length: 120 }, (_, i) =>
  i === 100 ? "Hege: the Nordvik contract is signed" : `Michael: filler line ${i}`,
).join("\n");

// Each render is a fresh history entry, as every navigation in the app is: the
// note opens a search's find bar once per entry.
function openNote(state?: unknown, overrides: Partial<Note> = {}, timeline: TimelineEntry[] = []) {
  const note = makeNote({
    id: "n1",
    title: "Weekly",
    body: "<p>Ask about the demo.</p><p>Book a demo room.</p>",
    transcript,
    ...overrides,
  });
  mockTauri({
    notes_list: () => [note],
    notes_get: () => note,
    note_timeline: () => timeline,
    note_timeline_repair: () => ({ repaired: false, coversTranscript: true }),
  });
  // StrictMode, as the app runs: effects run twice on mount.
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[{ pathname: "/note/n1", state, key: crypto.randomUUID() }]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    </StrictMode>,
  );
}

const findField = () => screen.queryByRole("textbox", { name: "Find in note" });
const root = (name: string) => document.querySelector(`[data-find-root="${name}"]`);

async function openFind(query: string) {
  await screen.findByRole("button", { name: "Toggle context panel" });
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  await userEvent.type(await screen.findByRole("textbox", { name: "Find in note" }), query);
}

function turn(label: string, text: string, chunkIdx: number, words = true): TimelineEntry {
  return {
    startMs: chunkIdx * 1000,
    endMs: chunkIdx * 1000 + 900,
    label,
    text,
    words: words
      ? text.split(" ").map((w, i) => ({ text: w, start_ms: chunkIdx * 1000 + i * 100, end_ms: chunkIdx * 1000 + i * 100 + 90 }))
      : [],
    sessionId: "s1",
    sessionIndex: 0,
    chunkIdx,
  };
}

describe("find in a note", () => {
  it("opens on ⌘F, counts the matches and steps through them", async () => {
    openNote();
    await screen.findByRole("button", { name: "Toggle context panel" });
    expect(findField()).toBeNull();

    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const field = await screen.findByRole("textbox", { name: "Find in note" });
    await waitFor(() => expect(document.activeElement).toBe(field));

    await userEvent.type(field, "demo");
    expect(await screen.findByText("1 of 2")).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("2 of 2")).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("1 of 2")).toBeTruthy();

    await userEvent.clear(field);
    await userEvent.type(field, "zebra");
    expect(await screen.findByText("No matches")).toBeTruthy();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(findField()).toBeNull());
  });

  it("reopens on the last query", async () => {
    openNote();
    await screen.findByRole("button", { name: "Toggle context panel" });
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    await userEvent.type(await screen.findByRole("textbox", { name: "Find in note" }), "demo");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(findField()).toBeNull());

    fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(((await screen.findByRole("textbox", { name: "Find in note" })) as HTMLInputElement).value).toBe(
      "demo",
    );
  });

  it("opened from search results, finds the match in the part of the note it was shown from", async () => {
    localStorage.setItem("humla.panelOpen", "false");
    openNote({ list: "/all-notes?q=nordvik&status=summarized", field: "transcript" });

    const field = (await screen.findByRole("textbox", { name: "Find in note" })) as HTMLInputElement;
    expect(field.value).toBe("nordvik");
    expect(document.activeElement).not.toBe(field);
    // Row 100 of a reader that only draws its first few.
    expect(await screen.findByText("1 of 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Toggle context panel" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Opening the panel for the match is not the user choosing to keep it open.
    expect(localStorage.getItem("humla.panelOpen")).toBe("false");
  });

  it("opened from a title match, starts at the first match anywhere in the note", async () => {
    openNote({ list: "/all-notes?q=demo", field: null });

    expect(await screen.findByText("1 of 2")).toBeTruthy();
  });

  it("opened from a match in the title alone, leaves the bar closed", async () => {
    openNote({ list: "/all-notes?q=weekly", field: null });
    await screen.findAllByText(/Ask about the demo/);
    expect(findField()).toBeNull();
  });

  it("opened from a match in the title and the body, opens on the body's matches", async () => {
    openNote({ list: "/all-notes?q=weekly%20demo", field: null });

    expect(await screen.findByText("1 of 2")).toBeTruthy();
  });

  it("counts every match of a common term in a long transcript and steps to one far down", async () => {
    openNote();
    await openFind("filler");
    expect(await screen.findByText("1 of 119")).toBeTruthy();
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(await screen.findByText("119 of 119")).toBeTruthy();
    expect(await screen.findByText("filler line 119")).toBeTruthy();
  });

  it("counts the panel tab that isn't open and opens it when stepping onto its match", async () => {
    openNote(undefined, { summary: "We agreed on the demo date." });
    await userEvent.click(await screen.findByRole("button", { name: /Transcript/ }));
    await waitFor(() => expect(root("summary")).toBeNull());

    await openFind("demo");
    expect(await screen.findByText("1 of 3")).toBeTruthy();
    await userEvent.keyboard("{Enter}{Enter}");
    expect(await screen.findByText("3 of 3")).toBeTruthy();
    await waitFor(() => expect(root("summary")).not.toBeNull());
  });

  it("with the panel closed, counts its matches and opens it when stepping onto one", async () => {
    localStorage.setItem("humla.panelOpen", "false");
    openNote(undefined, { summary: "We agreed on the demo date." });
    await openFind("demo");
    expect(await screen.findByText("1 of 3")).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Toggle context panel" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await userEvent.keyboard("{Enter}{Enter}");
    expect(await screen.findByText("3 of 3")).toBeTruthy();
    await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "true"));
    expect(localStorage.getItem("humla.panelOpen")).toBe("false");
  });

  it("opened on a transcript match, never makes a match in the notes current meanwhile", async () => {
    const registry = fakeHighlights();
    const current = () => registry.get("humla-find-current")?.ranges[0];
    const painted: (Range | undefined)[] = [];
    const observer = new MutationObserver(() => painted.push(current()));
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    openNote(
      { list: "/all-notes?q=demo", field: "transcript" },
      { transcript: transcript.replace("the Nordvik contract", "the demo contract") },
    );

    expect(await screen.findByText("3 of 3")).toBeTruthy();
    await waitFor(() => expect(root("transcript")?.contains(current()?.startContainer ?? null)).toBe(true));
    observer.disconnect();
    expect(painted.some((r) => r && root("notes")?.contains(r.startContainer))).toBe(false);
  });

  // Find counts a reader's rows from the note's text, so that text has to
  // follow what the reader draws: speaker titles at the start of a run only,
  // and a line under an unknown label drawn whole.
  const SPEAKERS = "Hege: hege here\nHege: hege again\nMichael: ask hege\nNot a speaker line about hege";

  it("counts the matches the plain transcript reader paints", async () => {
    const registry = fakeHighlights();
    openNote(undefined, { transcript: SPEAKERS });
    await userEvent.click(await screen.findByRole("button", { name: /Transcript/ }));
    await openFind("hege");
    expect(await screen.findByText("1 of 5")).toBeTruthy();
    await waitFor(() => expect(registry.get("humla-find")?.ranges).toHaveLength(5));
  });

  it("counts the matches the timeline reader paints", async () => {
    const registry = fakeHighlights();
    const timeline = [
      turn("Hege", "hege here", 0),
      turn("Hege", "hege again", 1),
      turn("Michael", "ask hege", 2, false),
      turn("", "hege without a speaker", 3),
    ];
    openNote(undefined, { transcript: timeline.map((e) => `${e.label}: ${e.text}`).join("\n") }, timeline);
    await userEvent.click(await screen.findByRole("button", { name: /Transcript/ }));
    await screen.findByText("ask hege");
    await openFind("hege");
    const status = await screen.findByText(/^1 of \d+$/);
    const total = Number(status.textContent!.split(" of ")[1]);
    await waitFor(() => expect(registry.get("humla-find")?.ranges).toHaveLength(total));
  });

  it("goes back to the search it was opened from", async () => {
    openNote({ list: "/all-notes?q=nordvik&status=summarized", field: "transcript" });
    await screen.findByRole("textbox", { name: "Find in note" });
    const hrefs = screen.getAllByRole("link", { name: /All notes/ }).map((l) => l.getAttribute("href"));
    expect(hrefs).toContain("/all-notes?q=nordvik&status=summarized");
  });
});
