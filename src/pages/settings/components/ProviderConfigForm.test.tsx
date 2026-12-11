import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProviderConfigForm } from "./ProviderConfigForm";
import { mockTauri } from "../../../test/tauri";

beforeEach(() => {
  mockTauri();
});

describe("ProviderConfigForm on a custom endpoint", () => {
  it("offers Custom, which starts with no model rather than a guessed one", async () => {
    const onChange = vi.fn();
    render(
      <ProviderConfigForm value={{ provider: "openai", model: "whisper-1" }} onChange={onChange} localModels={[]} />,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "OpenAI" }));
    await userEvent.click(screen.getByRole("option", { name: "Custom (OpenAI-compatible API)" }));
    expect(onChange).toHaveBeenCalledWith({ provider: "custom", model: "" });
  });

  it("takes any typed model", async () => {
    const onChange = vi.fn();
    render(
      <ProviderConfigForm
        value={{ provider: "custom", model: "elevenlabs/scribe-v2" }}
        onChange={onChange}
        localModels={[]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "elevenlabs/scribe-v2" }));
    const input = screen.getByRole("combobox", { name: "Custom endpoint model" });
    await userEvent.clear(input);
    await userEvent.type(input, "openai/whisper-1{Enter}");
    expect(onChange).toHaveBeenCalledWith({ provider: "custom", model: "openai/whisper-1" });
  });
});

describe("ProviderConfigForm's local models", () => {
  const model = (id: string, label: string, languages: string[], engine: "whisper" | "parakeet") => ({
    id,
    label,
    kind: languages.length ? ("language_specific" as const) : ("multilingual" as const),
    languages,
    languageCount: languages.length || 99,
    detectsLanguage: languages.length === 0,
    engine,
    downloaded: true,
  });
  const models = [
    model("large-v3-turbo-q5", "Large v3 Turbo", [], "whisper"),
    model("nb-whisper-large-q5", "NB Whisper Large", ["no", "nn"], "whisper"),
    model("pianissimo-no", "Pianissimo", ["no", "nn"], "parakeet"),
  ];
  const pianissimo = { provider: "local" as const, model_id: "pianissimo-no", preset: "quality", use_gpu: true };

  it("offers the models for the language, and keeps the chosen one listed", async () => {
    render(<ProviderConfigForm value={pianissimo} onChange={vi.fn()} localModels={models} filterLocalToLanguage="en" />);
    await userEvent.click(screen.getByRole("combobox", { name: "Pianissimo" }));
    const offered = screen.getAllByRole("option").map((o) => o.textContent);
    expect(offered.some((t) => t?.startsWith("Large v3 Turbo"))).toBe(true);
    expect(offered.some((t) => t?.startsWith("Pianissimo"))).toBe(true);
    expect(offered.some((t) => t?.startsWith("NB Whisper"))).toBe(false);
  });

  it("shows no Whisper settings for a Parakeet model", () => {
    render(<ProviderConfigForm value={pianissimo} onChange={vi.fn()} localModels={models} />);
    expect(screen.queryByText("Quality")).toBeNull();
  });
});
