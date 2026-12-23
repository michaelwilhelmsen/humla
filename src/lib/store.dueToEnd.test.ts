import { describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockTauri } from "../test/tauri";
import { bindBackendListeners, useRecordingStore } from "./store";

describe("a recording whose meeting was due to end", () => {
  it("is known until its meeting gets more time or it is over", async () => {
    mockTauri({}, { events: true });
    bindBackendListeners();
    await act(() => emit("meeting_due_to_end", { noteId: "n1", title: "Weekly sync" }));
    expect(useRecordingStore.getState().dueToEnd).toEqual({ noteId: "n1", title: "Weekly sync" });
    await act(() => emit("meeting_due_to_end", null));
    expect(useRecordingStore.getState().dueToEnd).toBeNull();
  });
});
