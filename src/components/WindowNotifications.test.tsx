import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { WindowNotification } from "../lib/ipc";
import { useRecordingStore } from "../lib/store";
import { mockTauri } from "../test/tauri";
import { WindowNotifications } from "./WindowNotifications";

const TAKE_NOTES: WindowNotification = {
  id: "calendar-event:1",
  title: "Take notes for Weekly sync?",
  body: "Design review is saved first.",
  actions: [
    { id: "take-notes", title: "Take notes" },
    { id: "not-this-series", title: "Not for this series" },
  ],
};

const DUE_TO_END: WindowNotification = {
  id: "meeting-due-to-end",
  title: "Weekly sync was due to end",
  body: "Stop recording?",
  actions: [{ id: "stop", title: "Stop recording" }],
};

let answers: unknown[];

beforeEach(() => {
  answers = [];
  mockTauri({ window_notification_answer: (args) => void answers.push(args) });
});

afterEach(() => useRecordingStore.setState({ notifications: [], status: { noteId: null, phase: "idle" } }));

function open(path: string, notifications: WindowNotification[]) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <WindowNotifications />
    </MemoryRouter>,
  );
  act(() => useRecordingStore.setState({ notifications }));
}

describe("WindowNotifications", () => {
  it("shows a notification with its buttons, and says which one was pressed", async () => {
    open("/", [TAKE_NOTES]);
    expect(screen.getByRole("status")).toHaveTextContent("Take notes for Weekly sync?");
    expect(screen.getByRole("status")).toHaveTextContent("Design review is saved first.");
    await userEvent.click(screen.getByRole("button", { name: "Not for this series" }));
    await userEvent.click(screen.getByRole("button", { name: "Take notes" }));
    expect(answers).toEqual([
      { id: "calendar-event:1", action: "not-this-series" },
      { id: "calendar-event:1", action: "take-notes" },
    ]);
  });

  it("closes one without answering it", async () => {
    open("/", [TAKE_NOTES]);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(answers).toEqual([{ id: "calendar-event:1", action: null }]);
  });

  it("leaves the offer to stop to the recording bar in the note being recorded", () => {
    useRecordingStore.setState({ status: { noteId: "n1", phase: "recording" } });
    open("/note/n1", [DUE_TO_END]);
    expect(screen.queryByText("Weekly sync was due to end")).not.toBeInTheDocument();
  });

  it("offers to stop everywhere else", () => {
    useRecordingStore.setState({ status: { noteId: "n1", phase: "recording" } });
    open("/note/n2", [DUE_TO_END]);
    expect(screen.getByText("Weekly sync was due to end")).toBeInTheDocument();
  });
});
