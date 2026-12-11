import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TranscriptionTab } from "./Transcription";
import { mockTauri } from "../../../test/tauri";
import type { ProviderConfig } from "../../../lib/ipc";
import { DEFAULTS, EMPTY_DIARIZE_STATE, EMPTY_LOCAL_STATE, type EditableKey } from "../types";

beforeEach(() => {
  mockTauri();
});

function renderTab(
  def: ProviderConfig,
  overrides: Partial<Record<EditableKey, string>> = {},
  local = EMPTY_LOCAL_STATE,
) {
  const update = vi.fn();
  render(
    <TranscriptionTab
      s={{ ...DEFAULTS, ...overrides } as Record<EditableKey, string>}
      update={update}
      transcribeConfig={{ default: def, per_language: {} }}
      setDefaultConfig={vi.fn()}
      setLanguageOverride={vi.fn()}
      removeLanguageOverride={vi.fn()}
      local={local}
      downloadModel={vi.fn()}
      deleteModel={vi.fn()}
      diarize={{ nemotron3: EMPTY_DIARIZE_STATE, community1: EMPTY_DIARIZE_STATE }}
      downloadDiarize={vi.fn()}
      deleteDiarize={vi.fn()}
    />,
  );
  return update;
}

describe("TranscriptionTab on a custom endpoint", () => {
  it("shows the shared endpoint in place of a key card", async () => {
    const update = renderTab(
      { provider: "custom", model: "elevenlabs/scribe-v2" },
      { custom_base_url: "https://openrouter.ai/api/v1" },
    );
    expect(screen.getByLabelText("Custom endpoint base URL")).toHaveValue("https://openrouter.ai/api/v1");
    expect(screen.queryByLabelText("Custom API key")).toBeNull();
    await userEvent.type(screen.getByLabelText("Custom endpoint base URL"), "/");
    expect(update).toHaveBeenCalledWith("custom_base_url", "https://openrouter.ai/api/v1/");
  });

  it("keeps the endpoint reachable for overrides when the default is another provider", async () => {
    renderTab({ provider: "openai", model: "whisper-1" });
    await userEvent.click(screen.getAllByRole("button", { name: /Advanced/ })[0]);
    expect(screen.getAllByLabelText("Custom endpoint base URL")).toHaveLength(1);
    expect(screen.queryByLabelText("Custom API key")).toBeNull();
  });
});

describe("TranscriptionTab's model passes (#217)", () => {
  it("turns the speaker check off", async () => {
    const update = renderTab({ provider: "openai", model: "whisper-1" });
    await userEvent.click(screen.getByRole("switch", { name: "Fix speaker changes" }));
    expect(update).toHaveBeenCalledWith("speaker_check", "false");
  });

  it("picks the clean model among the summary provider's, named with the provider", async () => {
    const update = renderTab({ provider: "openai", model: "whisper-1" }, { summary_provider: "openai" });
    await userEvent.click(await screen.findByRole("combobox", { name: "Default (gpt-6.2-sol)" }));
    await userEvent.click(await screen.findByRole("option", { name: "gpt-5.4-mini" }));
    expect(update).toHaveBeenCalledWith("clean_model", "openai:gpt-5.4-mini");
  });

  it("shows no clean model while cleaning is off", () => {
    renderTab({ provider: "openai", model: "whisper-1" }, { clean_transcripts: "false" });
    expect(screen.queryByRole("combobox", { name: "Default (gpt-6.2-sol)" })).toBeNull();
  });
});

describe("TranscriptionTab's default model", () => {
  it("offers every downloaded model, whatever the default language", async () => {
    const model = (id: string, label: string, languages: string[]) => ({
      id,
      label,
      sizeBytesHint: 0,
      kind: "language_specific" as const,
      languages,
      languageCount: languages.length,
      detectsLanguage: false,
      engine: "parakeet" as const,
      downloaded: true,
      sizeBytes: null,
      path: null,
    });
    renderTab(
      { provider: "local", model_id: "pianissimo-no", preset: "quality", use_gpu: true },
      { language: "no" },
      { ...EMPTY_LOCAL_STATE, models: [model("pianissimo-no", "Pianissimo", ["no", "nn"]), model("parakeet-v3", "Parakeet TDT v3", ["en", "sv"])] },
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Pianissimo" }));
    expect(screen.getAllByRole("option").some((o) => o.textContent?.startsWith("Parakeet TDT v3"))).toBe(true);
  });
});
