import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockTauri } from "../test/tauri";
import bannerRs from "../../src-tauri/src/calendar/banner.rs?raw";
import { DUE_TO_END_ID, type WindowNotification } from "./ipc";

const DETECTED: WindowNotification = { id: "n-1", title: "Meeting detected", body: "Zoom", actions: [] };
const PAUSED: WindowNotification = { id: "n-2", title: "Recording paused", body: "", actions: [] };

describe("the notifications for the window to show", () => {
  beforeEach(() => vi.resetModules());

  it("are those up already, then what the backend says", async () => {
    mockTauri({ window_notifications: () => [DETECTED] }, { events: true });
    const { bindBackendListeners, useRecordingStore } = await import("./store");
    bindBackendListeners();
    await waitFor(() => expect(useRecordingStore.getState().notifications).toEqual([DETECTED]));
    await act(() => emit("window_notifications", []));
    expect(useRecordingStore.getState().notifications).toEqual([]);
  });

  it("don't go back to an answer from before the last change", async () => {
    let answer = (_: WindowNotification[]) => {};
    const asked = new Promise<WindowNotification[]>((resolve) => (answer = resolve));
    mockTauri({ window_notifications: () => asked }, { events: true });
    const { bindBackendListeners, useRecordingStore } = await import("./store");
    bindBackendListeners();
    await act(() => emit("window_notifications", [PAUSED]));
    await act(async () => answer([DETECTED]));
    expect(useRecordingStore.getState().notifications).toEqual([PAUSED]);
  });
});

it("knows the offer to stop by the backend's id", () => {
  expect(bannerRs).toContain(`const STOP_ID: &str = "${DUE_TO_END_ID}";`);
});
