import { describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockTauri } from "../test/tauri";
import { bindBackendListeners, useRecordingStore } from "./store";

describe("a local model that doesn't support the note's language", () => {
  it("names the model used instead, or what to download", async () => {
    mockTauri({}, { events: true });
    bindBackendListeners();
    const from = "NB Whisper Large";
    await act(async () => {
      await emit("transcription_language_fallback", { noteId: "n1", language: "en", from, to: "Large v3 Turbo (quantized)" });
      await emit("transcription_language_fallback", { noteId: "n1", language: "en", from, to: null });
      await emit("transcription_language_fallback", { noteId: "n1", language: "auto", from, to: null });
    });
    expect(useRecordingStore.getState().flashes.map((f) => f.message)).toEqual([
      "NB Whisper Large doesn't support English, so Large v3 Turbo (quantized) transcribes this note.",
      "NB Whisper Large doesn't support English. Download a model that does in Settings → Transcription.",
      "NB Whisper Large doesn't detect languages. Download a multilingual model in Settings → Transcription.",
    ]);
  });
});
