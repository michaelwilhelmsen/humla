import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { emit } from "@tauri-apps/api/event";
import { useGlobalShortcuts } from "./shortcuts";
import { useNotesStore, useRecordingStore } from "./store";
import { useCloudStore } from "./cloud";
import { mockTauri } from "../test/tauri";
import { makeNote } from "../test/fixtures";

// The window-visible half of the global record hotkey (#21). The backend hands
// the trigger over rather than deciding, so this is where "one key that does
// what the screen implies" actually happens.

function Harness() {
  useGlobalShortcuts();
  return <div data-testid="at">{useLocation().pathname}</div>;
}

function mount(path: string, handlers: Record<string, (a: unknown) => unknown> = {}) {
  const calls: Record<string, unknown[]> = {};
  const record = (cmd: string) => (args: unknown) => {
    (calls[cmd] ??= []).push(args);
    return handlers[cmd]?.(args) ?? null;
  };
  mockTauri(
    {
      recording_start: record("recording_start"),
      recording_stop: record("recording_stop"),
      meeting_record: (args) => {
        (calls.meeting_record ??= []).push(args);
        return handlers.meeting_record ? handlers.meeting_record(args) : makeNote({ id: "fresh" });
      },
      notes_create: (args) => {
        (calls.notes_create ??= []).push(args);
        return makeNote({ id: "fresh" });
      },
    },
    { events: true },
  );
  // The hook reads the live URL, not the router's — `window.location` is what
  // the real app's address bar carries.
  window.history.replaceState({}, "", path);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Harness />
    </MemoryRouter>,
  );
  return calls;
}

beforeEach(() => {
  useRecordingStore.setState({ status: { noteId: null, phase: "idle" }, errors: [] });
  useNotesStore.setState({ notes: [makeNote({ id: "n1" })] });
  useCloudStore.setState(useCloudStore.getInitialState(), true);
});

describe("global record hotkey with the window on screen", () => {
  it("records the open note", async () => {
    const calls = mount("/note/n1");
    await emit("menubar://toggle-record");
    await waitFor(() => expect(calls.recording_start).toEqual([{ noteId: "n1" }]));
    expect(calls.notes_create).toBeUndefined();
  });

  it("makes a note first when none is open", async () => {
    const calls = mount("/");
    await emit("menubar://toggle-record");
    await waitFor(() => expect(calls.recording_start).toEqual([{ noteId: "fresh" }]));
    expect(calls.notes_create).toHaveLength(1);
  });

  it("leaves the new note unfiled even with a folder on screen", async () => {
    useNotesStore.setState({ folders: [{ id: "f1", name: "Engineering", created_at: 0, updated_at: 0 }] });
    const calls = mount("/folder/f1");
    await emit("menubar://toggle-record");
    await waitFor(() => expect(calls.recording_start).toEqual([{ noteId: "fresh" }]));
    expect(calls.notes_create).toEqual([{ folderId: null }]);
  });

  it("stops a recording in flight", async () => {
    useRecordingStore.setState({ status: { noteId: "n1", phase: "recording" } });
    const calls = mount("/note/n1");
    await emit("menubar://toggle-record");
    await waitFor(() => expect(calls.recording_stop).toHaveLength(1));
    expect(calls.recording_start).toBeUndefined();
  });

  // A failed start has to surface: the hotkey may have been pressed from
  // another app, so there is no button that visibly did nothing.
  it("reports a failed start as an error", async () => {
    const calls = mount("/note/n1", {
      recording_start: () => {
        throw new Error("Microphone permission required");
      },
    });
    await emit("menubar://toggle-record");
    await waitFor(() => expect(calls.recording_start).toHaveLength(1));
    await waitFor(() =>
      expect(useRecordingStore.getState().errors.map((e) => e.message).join(" ")).toMatch(
        /Microphone permission required/,
      ),
    );
  });
});

// The window-visible half of a detected meeting's prompt (#86). The backend
// makes the note and starts the recording; only the window knows which note is
// open, so it says, and follows the recording to its note.
describe("taking notes for a detected meeting with the window on screen", () => {
  it("offers the open note", async () => {
    const calls = mount("/note/n1", { meeting_record: () => makeNote({ id: "n1" }) });
    await emit("meeting://take-notes");
    await waitFor(() => expect(calls.meeting_record).toEqual([{ noteId: "n1" }]));
    expect(screen.getByTestId("at").textContent).toBe("/note/n1");
  });

  it("follows the recording to a new note when none is open", async () => {
    const calls = mount("/");
    await emit("meeting://take-notes");
    await waitFor(() => expect(calls.meeting_record).toEqual([{ noteId: null }]));
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/note/fresh"));
    expect(useNotesStore.getState().notes.map((n) => n.id)).toContain("fresh");
  });

  it("never offers a note this user may only read", async () => {
    useNotesStore.setState({ notes: [makeNote({ id: "n1", workspace_id: "w1" })] });
    useCloudStore.setState({
      status: {
        ...useCloudStore.getState().status,
        workspaces: [{ id: "w1", name: "K2", role: "viewer", plan_status: "active" }],
      } as ReturnType<typeof useCloudStore.getState>["status"],
    });
    const calls = mount("/note/n1");
    await emit("meeting://take-notes");
    await waitFor(() => expect(calls.meeting_record).toEqual([{ noteId: null }]));
  });

  it("reports a failed start as an error", async () => {
    const calls = mount("/note/n1", {
      meeting_record: () => {
        throw new Error("Microphone permission required");
      },
    });
    await emit("meeting://take-notes");
    await waitFor(() => expect(calls.meeting_record).toHaveLength(1));
    await waitFor(() =>
      expect(useRecordingStore.getState().errors.map((e) => e.message).join(" ")).toMatch(
        /Microphone permission required/,
      ),
    );
  });
});
