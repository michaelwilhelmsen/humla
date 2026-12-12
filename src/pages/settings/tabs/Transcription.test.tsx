import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TranscriptionTab } from "./Transcription";
import { mockTauri } from "../../../test/tauri";
import { localModel, transcriptionProps } from "../../../test/transcriptionProps";
import { EMPTY_LOCAL_STATE } from "../types";

const turbo = localModel("large-v3-turbo-q5", "Large v3 Turbo", []);
const pianissimo = localModel("pianissimo-no", "Pianissimo", ["no", "nn"], { engine: "parakeet" });
const parakeet = localModel("parakeet-v3", "Parakeet TDT v3", ["en", "sv", "de"], { downloaded: false, engine: "parakeet" });
const models = [turbo, pianissimo, parakeet];
const local = { ...EMPTY_LOCAL_STATE, models };
const onTurbo = { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true } as const;

let keys: Record<string, string> = {};
beforeEach(() => {
  keys = { openai: "stored" };
  mockTauri({
    provider_key_get: (args) => keys[(args as { provider: string }).provider] ?? null,
  });
});

const rowOf = (name: string) => screen.getAllByText(name)[0].closest("div.flex") as HTMLElement;

describe("Settings → Transcription's rows", () => {
  it("lists each language by name, then other languages", () => {
    render(
      <TranscriptionTab
        {...transcriptionProps(onTurbo, {
          local,
          perLanguage: { sv: onTurbo, no: { ...onTurbo, model_id: "pianissimo-no" } },
        })}
      />,
    );
    const names = screen
      .getAllByRole("combobox", { name: /^Model for/ })
      .map((c) => c.getAttribute("aria-label"));
    expect(names).toEqual(["Model for Norwegian", "Model for Swedish", "Model for other languages"]);
    expect(screen.queryByRole("button", { name: "Remove Other languages" })).toBeNull();
  });

  it("removes a language", async () => {
    const props = transcriptionProps(onTurbo, { local, perLanguage: { sv: onTurbo } });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove Swedish" }));
    expect(props.removeLanguageOverride).toHaveBeenCalledWith("sv");
  });

  it("adds a language picked from the search", async () => {
    const props = transcriptionProps(onTurbo, { local, perLanguage: { sv: onTurbo } });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose a model for a language" }));
    await userEvent.type(screen.getByRole("combobox", { name: "Choose a model for a language" }), "Dan");
    expect(screen.queryByRole("option", { name: "Swedish" })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: "Danish" }));
    expect(props.addLanguage).toHaveBeenCalledWith("da");
  });

  it("offers only the models on this Mac that take a row's language, then the cloud", async () => {
    render(<TranscriptionTab {...transcriptionProps(onTurbo, { local, perLanguage: { sv: onTurbo } })} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Model for Swedish" }));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options.some((o) => o.startsWith("Parakeet TDT v3"))).toBe(true);
    expect(options.some((o) => o.startsWith("Pianissimo"))).toBe(false);
    expect(screen.getByRole("group", { name: "Cloud" })).toBeInTheDocument();
  });

  it("offers every model on this Mac for other languages", async () => {
    render(<TranscriptionTab {...transcriptionProps(onTurbo, { local })} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Default model for all languages" }));
    expect(screen.getAllByRole("option").some((o) => o.textContent?.startsWith("Pianissimo"))).toBe(true);
  });

  it("asks for a model that isn't downloaded through the hook, which keeps the row's model", async () => {
    const props = transcriptionProps(onTurbo, { local, perLanguage: { sv: onTurbo } });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Model for Swedish" }));
    await userEvent.click(screen.getByRole("option", { name: /Parakeet TDT v3/ }));
    expect(props.chooseTranscriber).toHaveBeenCalledWith("sv", {
      provider: "local",
      model_id: "parakeet-v3",
      preset: "quality",
      use_gpu: true,
    });
  });

  it("shows a row's download in progress while it keeps its model", () => {
    render(
      <TranscriptionTab
        {...transcriptionProps(onTurbo, {
          local: { models, downloading: { "parakeet-v3": { received: 50, total: 200 } } },
          pending: { sv: { modelId: "parakeet-v3", failed: false } },
          perLanguage: { sv: onTurbo },
        })}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Model for Swedish" })).toHaveTextContent("Large v3 Turbo");
    expect(within(rowOf("Swedish")).getByText("25%")).toBeInTheDocument();
  });

  it("offers to try a failed download again", async () => {
    const props = transcriptionProps(onTurbo, {
      local,
      pending: { sv: { modelId: "parakeet-v3", failed: true } },
      perLanguage: { sv: onTurbo },
    });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(within(rowOf("Swedish")).getByRole("button", { name: /Try again/ }));
    expect(props.downloadModel).toHaveBeenCalledWith("parakeet-v3");
  });

  it("asks for a key on a cloud row without one", async () => {
    render(
      <TranscriptionTab
        {...transcriptionProps({ provider: "deepgram", model: "nova-3" }, { local, perLanguage: { sv: { provider: "openai", model: "whisper-1" } } })}
      />,
    );
    const chip = await within(rowOf("Other languages")).findByRole("button", { name: /Add key/ });
    expect(within(rowOf("Swedish")).queryByRole("button", { name: /Add key/ })).toBeNull();
    await userEvent.click(chip);
    expect(await screen.findByLabelText("Deepgram API key")).toBeInTheDocument();
  });

  it("asks to set up a custom endpoint with no URL", () => {
    render(<TranscriptionTab {...transcriptionProps({ provider: "custom", model: "" }, { local })} />);
    expect(within(rowOf("Default for all languages")).getByRole("button", { name: "Set up" })).toBeInTheDocument();
  });
});

describe("Settings → Transcription under local_only", () => {
  beforeEach(() => {
    mockTauri({
      org_status: () => ({
        policy: {
          org_name: "Northwind",
          reason: "Nothing leaves this Mac.",
          local_only: true,
          retention_days: 0,
          telemetry_off: false,
          audio_forbidden: false,
          rules: [{ kind: "local_only", source: "Northwind", reason: "Nothing leaves this Mac." }],
        },
      }),
      provider_key_get: () => {
        throw new Error("no key is read under local_only");
      },
    });
  });

  it("hides the cloud and shows a cloud row on this Mac", async () => {
    render(
      <TranscriptionTab
        {...transcriptionProps({ provider: "deepgram", model: "nova-3" }, { local, perLanguage: { no: { provider: "groq", model: "whisper-large-v3-turbo" } } })}
      />,
    );
    await screen.findByRole("button", { name: /On this Mac only/ });
    expect(screen.getByRole("combobox", { name: "Model for other languages" })).toHaveTextContent("Large v3 Turbo");
    await userEvent.click(screen.getByRole("combobox", { name: "Model for Norwegian" }));
    expect(screen.queryByRole("group", { name: "Cloud" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add key/ })).toBeNull();
  });
});

describe("Settings → Transcription's models on this Mac", () => {
  it("marks a model in use and offers to delete the rest", async () => {
    const props = transcriptionProps(onTurbo, { local });
    render(<TranscriptionTab {...props} />);
    expect(within(screen.getByTitle(/recommended default/).parentElement!).getByRole("img", { name: "In use" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete Pianissimo" }));
    expect(props.deleteModel).toHaveBeenCalledWith("pianissimo-no");
  });

  it("downloads and cancels a model from More models", async () => {
    const props = transcriptionProps(onTurbo, {
      local: { models, downloading: {} },
    });
    const { rerender } = render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "More models" }));
    await userEvent.click(screen.getByRole("button", { name: "Download Parakeet TDT v3" }));
    expect(props.downloadModel).toHaveBeenCalledWith("parakeet-v3");
    rerender(<TranscriptionTab {...props} local={{ models, downloading: { "parakeet-v3": { received: 1, total: 2 } } }} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel download" }));
    expect(props.cancelDownload).toHaveBeenCalledWith("parakeet-v3");
  });
});

describe("Settings → Transcription's model passes (#217)", () => {
  it("turns the speaker check off", async () => {
    const props = transcriptionProps(onTurbo);
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("switch", { name: "Fix speaker changes" }));
    expect(props.update).toHaveBeenCalledWith("speaker_check", "false");
  });

  it("offers to set up summaries when their provider has no key", async () => {
    keys = {};
    render(<TranscriptionTab {...transcriptionProps(onTurbo, { settings: { summary_provider: "openai" } })} />);
    expect(await screen.findByRole("button", { name: "Set up summaries" })).toBeEnabled();
  });

  it("picks the clean model among the summary provider's, under Advanced", async () => {
    const props = transcriptionProps(onTurbo, { settings: { summary_provider: "openai" } });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Default (gpt-6.2-sol)" }));
    await userEvent.click(await screen.findByRole("option", { name: "gpt-5.4-mini" }));
    expect(props.update).toHaveBeenCalledWith("clean_model", "openai:gpt-5.4-mini");
  });

  it("sets the Whisper quality for every Whisper row", async () => {
    const props = transcriptionProps(onTurbo, { local });
    render(<TranscriptionTab {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    await userEvent.click(screen.getByRole("radio", { name: "Fast" }));
    expect(props.setWhisperQuality).toHaveBeenCalledWith("fast");
  });
});
