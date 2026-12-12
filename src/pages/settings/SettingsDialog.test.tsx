import { describe, it, expect } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestReleases } from "../../content/releases";
import { writeSetting } from "../../lib/settingsBus";
import { renderApp, openSettingsFromSidebar } from "../../test/app";

describe("settings dialog", () => {
  it("dismisses release notes before opening Settings with the keyboard shortcut", async () => {
    const title = latestReleases[0].title;
    renderApp("/");
    await userEvent.click(await screen.findByRole("button", { name: (name) => name.includes(title) }));
    expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: ",", metaKey: true });

    const settings = await screen.findByRole("dialog", { name: "Settings" });
    expect(screen.queryByRole("dialog", { name: title })).not.toBeInTheDocument();
    expect(settings).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("opens over the current view instead of replacing it", async () => {
    renderApp("/");
    // Home is up once the onboarding flag resolves.
    await screen.findByRole("button", { name: /new note/i });

    await openSettingsFromSidebar();
    // The view we came from is still mounted behind the dialog.
    expect(
      screen.getByRole("button", { name: /new note/i }),
    ).toBeInTheDocument();
  });

  it("closes on Escape and restores the previous URL", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    await openSettingsFromSidebar();
    expect(screen.getByTestId("location")).toHaveTextContent("/settings");

    await userEvent.keyboard("{Escape}");

    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(
      screen.getByRole("button", { name: /new note/i }),
    ).toBeInTheDocument();
  });

  it("closes via the ✕ button", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    const dialog = await openSettingsFromSidebar();

    await userEvent.click(
      within(dialog).getByRole("button", { name: /close settings/i }),
    );

    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("opens directly with no prior view: dialog over Home, closes to Home", async () => {
    renderApp("/settings");
    await screen.findByRole("dialog", { name: /settings/i });
    // Home is the fallback background.
    expect(
      await screen.findByRole("button", { name: /new note/i }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("restores the exact view it was opened from", async () => {
    renderApp("/trash");
    await screen.findByRole("link", { name: /settings/i });
    await openSettingsFromSidebar();
    expect(screen.getByTestId("location")).toHaveTextContent("/settings");

    await userEvent.keyboard("{Escape}");

    expect(screen.getByTestId("location")).toHaveTextContent(/^\/trash$/);
  });

  it("persists the keep-audio toggle in the Recording section", async () => {
    const saved: Record<string, string> = {};
    renderApp("/settings?tab=recording", {
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        saved[key] = value;
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    const toggle = await within(dialog).findByRole("switch", {
      name: /keep recorded audio/i,
    });
    expect(toggle).not.toBeChecked();

    await userEvent.click(toggle);

    expect(toggle).toBeChecked();
    expect(saved.keep_audio).toBe("true");
  });

  // #180: defaults on for a fresh install and for a library with no
  // `keep_awake` row, and only an explicit off persists "false".
  it("shows the keep-awake toggle on by default and persists turning it off", async () => {
    const saved: Record<string, string> = {};
    renderApp("/settings?tab=recording", {
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        saved[key] = value;
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    const toggle = await within(dialog).findByRole("switch", {
      name: /keep mac awake while recording/i,
    });
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(saved.keep_awake).toBe("false");
  });

  // #24: the toggle's copy is the privacy promise, so it has to state which of
  // the two regimes is in force rather than describing the feature generically.
  it("states that nothing is stored while keep-audio is off", async () => {
    renderApp("/settings?tab=recording", {
      settings_set: () => null,
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    const toggle = await within(dialog).findByRole("switch", {
      name: /keep recorded audio/i,
    });

    expect(within(dialog).getByText(/transcript only/i)).toBeInTheDocument();

    await userEvent.click(toggle);

    expect(
      within(dialog).getByText(/for playback and speaker re-detection/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByText(/transcript only/i),
    ).not.toBeInTheDocument();
  });

  // #146: deferring transcription only makes sense when the audio survives the
  // recording, so the toggle is *absent* until retention is on rather than
  // present-and-disabled — a greyed switch invites the user to wonder why.
  it("reveals Transcribe manually only once keep-audio is on", async () => {
    const saved: Record<string, string> = {};
    renderApp("/settings?tab=recording", {
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        saved[key] = value;
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    const keep = await within(dialog).findByRole("switch", {
      name: /keep recorded audio/i,
    });

    expect(
      within(dialog).queryByRole("switch", { name: /transcribe manually/i }),
    ).not.toBeInTheDocument();

    await userEvent.click(keep);

    const manual = within(dialog).getByRole("switch", {
      name: /transcribe manually/i,
    });
    // Off by default: turning retention on must not silently change how
    // recordings are transcribed.
    expect(manual).not.toBeChecked();
    expect(saved.transcribe_manually).toBeUndefined();

    await userEvent.click(manual);
    expect(manual).toBeChecked();
    expect(saved.transcribe_manually).toBe("true");

    // Turning retention back off hides it again — and the backend gate means
    // it is inert regardless of the stored value.
    await userEvent.click(keep);
    expect(
      within(dialog).queryByRole("switch", { name: /transcribe manually/i }),
    ).not.toBeInTheDocument();
  });

  it("deletes stored audio for existing notes behind an inline confirm", async () => {
    let deleted = 0;
    renderApp("/settings?tab=recording", {
      settings_set: () => null,
      // Stateful, like the real backend: once swept, there is nothing left.
      stored_audio_stats: () =>
        deleted > 0
          ? { notes: 0, files: 0, bytes: 0, noteIds: [] }
          : { notes: 3, files: 5, bytes: 12 * 1024 * 1024, noteIds: ["a", "b", "c"] },
      delete_stored_audio: () => {
        deleted += 1;
        return 5;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    // The action names what it would remove — the deletion is irreversible.
    const start = await within(dialog).findByRole("button", {
      name: /delete stored audio/i,
    });
    expect(within(dialog).getByText(/3 notes/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/12 MB/i)).toBeInTheDocument();

    // First click arms, it does not delete (Tauri's webview no-ops
    // window.confirm, so the confirm is a second button).
    await userEvent.click(start);
    expect(deleted).toBe(0);

    await userEvent.click(
      within(dialog).getByRole("button", { name: /^delete 5 files$/i }),
    );
    expect(deleted).toBe(1);
    // Nothing left to delete → the action retires itself.
    expect(
      await within(dialog).findByText(/no audio stored/i),
    ).toBeInTheDocument();
  });

  it("offers no cleanup action when no audio is stored", async () => {
    renderApp("/settings?tab=recording", { settings_set: () => null });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await within(dialog).findByRole("switch", { name: /keep recorded audio/i });

    expect(
      within(dialog).queryByRole("button", { name: /delete stored audio/i }),
    ).not.toBeInTheDocument();
  });

  it("switches theme via the segmented control in General", async () => {
    renderApp("/settings?tab=general");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    const group = await within(dialog).findByRole("radiogroup", {
      name: /light or dark/i,
    });
    const dark = within(group).getByRole("radio", { name: /dark/i });
    expect(dark).not.toBeChecked();

    await userEvent.click(dark);

    expect(dark).toBeChecked();
  });

  it("keeps keyboard navigation in settings and selects adjacent options", async () => {
    renderApp("/settings?tab=general");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    const close = within(dialog).getByRole("button", { name: "Close settings" });
    close.focus();
    await userEvent.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await userEvent.tab();
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "k", metaKey: true });
    expect(close).toHaveFocus();
    const style = within(dialog).getByRole("radiogroup", { name: "Style" });
    within(style).getByRole("radio", { checked: true }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(style).getByRole("radio", { name: "Graphite" })).toHaveFocus();
  });

  it("Escape in an open select closes the select, not the dialog", async () => {
    renderApp("/settings?tab=transcription");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    // Open the Language select's listbox.
    const trigger = await within(dialog).findByRole("combobox", {
      name: /language for new notes/i,
    });
    await userEvent.click(trigger);
    expect(within(dialog).getByRole("listbox")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    // First Escape only dismisses the listbox — the dialog survives.
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /settings/i }),
    ).toBeInTheDocument();
  });

  it("Escape in a nested modal closes only that modal, not the dialog", async () => {
    renderApp("/settings?tab=templates");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    // The template editor is a Modal nested inside the dialog.
    await userEvent.click(
      await within(dialog).findByRole("button", { name: /new template/i }),
    );
    const editor = await screen.findByRole("dialog", { name: /new template/i });
    expect(editor).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    // Editor dismissed; the settings dialog (and any typed work behind it)
    // survives.
    expect(
      screen.queryByRole("dialog", { name: /new template/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /settings/i }),
    ).toBeInTheDocument();
  });

  it("backdrop click with an open select dismisses only the select", async () => {
    renderApp("/settings?tab=transcription");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    const trigger = await within(dialog).findByRole("combobox", {
      name: /language for new notes/i,
    });
    await userEvent.click(trigger);
    expect(within(dialog).getByRole("listbox")).toBeInTheDocument();

    // The open listbox is modal, so the backdrop underneath is inert — the
    // pointerdown lands on the select's dismiss layer and never reaches it.
    fireEvent.pointerDown(screen.getByTestId("settings-backdrop"));

    // First backdrop press only dismisses the popover.
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /settings/i }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("settings-backdrop"));
    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
  });

  it("⌘, with the dialog already open doesn't stack history entries", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    await openSettingsFromSidebar();

    // ⌘, again while open — must not push a second /settings entry.
    await userEvent.keyboard("{Meta>},{/Meta}");
    expect(
      screen.getByRole("dialog", { name: /settings/i }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    // One Escape closes it and we're back where we started.
    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("has no search field until filtering actually works", async () => {
    // Maintainer call (2026-07-09): a dead search box promises something
    // the dialog can't do — removed until the filter ships.
    renderApp("/settings");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await within(dialog).findByRole("tab", { name: "Recording" });
    expect(within(dialog).queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("groups the sections under Content, Setup and Account", async () => {
    renderApp("/settings");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    const groups = within(dialog)
      .getAllByRole("group")
      .map((g) => ({
        label: g.getAttribute("aria-label"),
        tabs: within(g).getAllByRole("tab").map((t) => t.textContent),
      }));
    expect(groups).toEqual([
      { label: "Content", tabs: ["Templates", "Vocabulary"] },
      { label: "Setup", tabs: ["Recording", "Transcription", "Summaries", "Chat"] },
      { label: "Account", tabs: ["Account", "General"] },
    ]);
    // Captions are text, not something to click.
    expect(within(dialog).queryByRole("button", { name: "Content" })).toBeNull();
    expect(within(dialog).queryByRole("tab", { name: "Setup" })).toBeNull();
  });

  it("gives every sidebar section a decorative icon", async () => {
    renderApp("/settings");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    for (const tab of within(dialog).getAllByRole("tab")) {
      const icon = tab.querySelector("svg");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("moves focus into the dialog on open and back to the trigger on close", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    const dialog = await openSettingsFromSidebar();

    // Keyboard/AT users land inside the dialog, not on the page behind it.
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await userEvent.keyboard("{Escape}");

    expect(screen.getByRole("link", { name: /settings/i })).toHaveFocus();
  });

  it("keeps the app sidebar mounted behind the dialog", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    await openSettingsFromSidebar();

    // The nav we clicked is still there behind the dim — settings no longer
    // swaps the app shell out or auto-collapses the sidebar.
    expect(
      screen.getByRole("link", { name: /settings/i }),
    ).toBeInTheDocument();
  });

  it("resolves legacy deep links to their new sections", async () => {
    // `keys` tab is dissolved: it anchors to Transcription, whose keys live
    // under Advanced.
    renderApp("/settings?tab=keys");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    expect(
      within(dialog).getByRole("tab", { name: "Transcription" }),
    ).toHaveAttribute("aria-selected", "true");

    await userEvent.click(await within(dialog).findByRole("button", { name: "Advanced" }));
    for (const name of [/openai api key/i, /deepgram api key/i, /groq api key/i]) {
      expect(await within(dialog).findByLabelText(name)).toBeInTheDocument();
    }
  });

  it("sends links aimed at the prompts or vocabulary to their new sections", async () => {
    renderApp("/settings?tab=prompts");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    expect(within(dialog).getByRole("tab", { name: "Templates" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("the summaries link opens Templates", async () => {
    renderApp("/settings?tab=summaries");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await userEvent.click(await within(dialog).findByRole("button", { name: "Edit templates" }));
    expect(within(dialog).getByRole("tab", { name: "Templates" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("vocabulary lives in its own section, not Transcription", async () => {
    renderApp("/settings?tab=transcription");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await within(dialog).findByRole("tab", { name: "Transcription" });
    expect(within(within(dialog).getByRole("tabpanel")).queryByText(/vocabulary|custom terms/i)).toBeNull();

    await userEvent.click(within(dialog).getByRole("tab", { name: "Vocabulary" }));
    expect(await within(dialog).findByLabelText("Add a term")).toBeInTheDocument();
  });

  it("the default language lives in Transcription and persists", async () => {
    const writes: Record<string, string> = {};
    renderApp("/settings?tab=transcription", {
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        writes[key] = value;
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    // Relocated from General (#15): the language sits with the engine that
    // consumes it.
    const trigger = await within(dialog).findByRole("combobox", {
      name: /language for new notes/i,
    });
    await userEvent.click(trigger);
    await userEvent.click(
      within(dialog).getByRole("option", { name: /^english/i }),
    );
    expect(writes.language).toBe("en");

    // And General no longer offers it.
    await userEvent.click(within(dialog).getByRole("tab", { name: "General" }));
    expect(
      within(dialog).queryByRole("button", { name: /norwegian|english/i }),
    ).not.toBeInTheDocument();
  });

  it("lists who transcribes, ending with other languages", async () => {
    renderApp("/settings?tab=transcription", {
      get_transcribe_config: () => ({
        default: { provider: "openai", model: "whisper-1" },
        per_language: { sv: { provider: "groq", model: "whisper-large-v3-turbo" } },
      }),
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    expect(await within(dialog).findByRole("combobox", { name: "Model for Swedish" })).toHaveTextContent(
      "whisper-large-v3-turbo",
    );
    expect(within(dialog).getByRole("combobox", { name: "Model for other languages" })).toHaveTextContent(
      "whisper-1",
    );
  });

  it("sets the Whisper quality of every Whisper row under Advanced", async () => {
    const writes: { config: { default: { preset?: string }; per_language: Record<string, { preset?: string }> } }[] = [];
    const turbo = { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true };
    renderApp("/settings?tab=transcription", {
      get_transcribe_config: () => ({ default: turbo, per_language: { sv: turbo } }),
      local_models: () => [
        {
          id: "large-v3-turbo-q5",
          label: "Large v3 Turbo",
          sizeBytesHint: 1,
          kind: "multilingual",
          languages: [],
          languageCount: 99,
          detectsLanguage: true,
          engine: "whisper",
          downloaded: true,
          sizeBytes: 1,
          path: null,
        },
      ],
      set_transcribe_config: (args) => {
        writes.push(args as (typeof writes)[number]);
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await within(dialog).findByRole("combobox", { name: "Model for Swedish" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    await userEvent.click(await within(dialog).findByRole("radio", { name: "Balanced" }));
    expect(writes.at(-1)?.config.default.preset).toBe("balanced");
    expect(writes.at(-1)?.config.per_language.sv.preset).toBe("balanced");
    expect(within(dialog).queryByRole("switch", { name: /metal/i })).toBeNull();
  });

  it("keeps the expert thresholds under Advanced: Community-1's in developer mode, silence in Recording", async () => {
    const writes: Record<string, string> = {};
    renderApp("/settings?tab=transcription", {
      settings_get: (args) => {
        const key = (args as { key: string }).key;
        if (key === "onboarding_completed") return "true";
        return key === "developer_mode" ? "true" : null;
      },
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        writes[key] = value;
        return null;
      },
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    await within(dialog).findByText(/speaker labels/i);
    expect(within(dialog).queryByLabelText(/community-1 clustering threshold/i)).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    const field = await within(dialog).findByLabelText(/community-1 clustering threshold/i);
    await userEvent.clear(field);
    await userEvent.type(field, "0.6");
    expect(writes.community1_threshold).toBe("0.6");
    expect(within(dialog).queryByText(/silence rms threshold/i)).toBeNull();

    await userEvent.click(within(dialog).getByRole("tab", { name: "Recording" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Advanced" }));
    expect(within(dialog).getByLabelText(/silence rms threshold/i)).toBeInTheDocument();
  });

  describe("speaker label engines", () => {
    function renderEngines(opts: { stored: string | null; downloaded: string[] }) {
      const writes: Record<string, string> = {};
      renderApp("/settings?tab=transcription", {
        settings_get: (args) => {
          const key = (args as { key: string }).key;
          if (key === "onboarding_completed") return "true";
          return key === "diarize_model" ? opts.stored : null;
        },
        settings_set: (args) => {
          const { key, value } = args as { key: string; value: string };
          writes[key] = value;
          return null;
        },
        diarize_status: (args) => {
          const downloaded = opts.downloaded.includes((args as { engine: string }).engine);
          return {
            downloaded,
            needsWarmUp: false,
            warmUpError: null,
            sizeBytes: downloaded ? 1 : null,
            path: downloaded ? "/m" : null,
          };
        },
      });
      return writes;
    }

    const engine = (dialog: HTMLElement) =>
      within(dialog).findByRole("combobox", { name: "Speaker label engine" });

    it("offers Nemotron 3 and Community-1, and nothing else", async () => {
      renderEngines({ stored: null, downloaded: [] });
      const dialog = await screen.findByRole("dialog", { name: /settings/i });
      await userEvent.click(await engine(dialog));
      expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual([
        "Nemotron 3",
        "Community-1",
      ]);
    });

    it("selects Nemotron 3 on a fresh install", async () => {
      renderEngines({ stored: null, downloaded: ["community1"] });
      const dialog = await screen.findByRole("dialog", { name: /settings/i });
      expect(await engine(dialog)).toHaveTextContent("Nemotron 3");
    });

    it("follows a switch made from Home while it is open", async () => {
      renderEngines({ stored: "community1", downloaded: ["community1", "nemotron3"] });
      const dialog = await screen.findByRole("dialog", { name: /settings/i });
      await waitFor(async () => expect(await engine(dialog)).toHaveTextContent("Community-1"));

      await act(async () => {
        await writeSetting("diarize_model", "nemotron3");
      });

      expect(await engine(dialog)).toHaveTextContent("Nemotron 3");
    });

    it("switches to an engine whose model is downloaded", async () => {
      const writes = renderEngines({ stored: "community1", downloaded: ["community1", "nemotron3"] });
      const dialog = await screen.findByRole("dialog", { name: /settings/i });
      await within(dialog).findAllByRole("img", { name: "In use" });
      await waitFor(async () => expect(await engine(dialog)).toHaveTextContent("Community-1"));
      await userEvent.click(await engine(dialog));
      await userEvent.click(within(dialog).getByRole("option", { name: "Nemotron 3" }));
      expect(writes.diarize_model).toBe("nemotron3");
    });
  });

  it("summaries: labeled provider rows with the OpenAI key inline, preset relocated", async () => {
    renderApp("/settings?tab=summaries");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    expect(await within(dialog).findByText("Provider")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/local keeps the transcript on your mac/i),
    ).toBeInTheDocument();
    // Key inline under the cloud provider — no separate keys surface.
    expect(
      await within(dialog).findByLabelText(/openai api key/i),
    ).toBeInTheDocument();
    // Default template moved here from General.
    expect(
      within(dialog).getByRole("combobox", { name: /meeting/i }),
    ).toBeInTheDocument();
    // The templates themselves live in Content → Templates.
    expect(within(dialog).queryByRole("button", { name: /new template/i })).toBeNull();

    await userEvent.click(within(dialog).getByRole("tab", { name: "General" }));
    expect(
      within(dialog).queryByRole("combobox", { name: /meeting/i }),
    ).not.toBeInTheDocument();
  });

  it("summaries local provider connects through OllamaConnect", async () => {
    const writes: Record<string, string> = {};
    renderApp("/settings?tab=summaries", {
      settings_get: (args) => {
        const key = (args as { key?: string }).key;
        if (key === "onboarding_completed") return "true";
        if (key === "summary_provider") return "local";
        return null;
      },
      settings_set: (args) => {
        const { key, value } = args as { key: string; value: string };
        writes[key] = value;
        return null;
      },
      local_llm_list_models: () => ["qwen3:8b", "llama3.2:3b"],
    });
    const dialog = await screen.findByRole("dialog", { name: /settings/i });

    // Reachable server → connected state, no manual Refresh dance.
    expect(await within(dialog).findByText(/connected/i)).toBeInTheDocument();
    // Thinking mode is a Toggle, not a checkbox.
    expect(
      within(dialog).getByRole("switch", { name: /thinking/i }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole("combobox", { name: /choose a model|qwen3/i }),
    );
    await userEvent.click(
      within(dialog).getByRole("option", { name: "qwen3:8b" }),
    );
    expect(writes.local_llm_model).toBe("qwen3:8b");
  });

  it("deep-links ?tab=account to the merged Account section", async () => {
    renderApp("/settings?tab=account");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    expect(
      within(dialog).getByRole("tab", { name: "Account" }),
    ).toHaveAttribute("aria-selected", "true");
    // Signed out: the merged section is just the connect surface — workspace
    // management appears in the same section once signed in (covered in
    // AccountSection.test.tsx).
    expect(
      await within(dialog).findByRole("heading", { name: /connect to sync/i }),
    ).toBeInTheDocument();
  });

  it("switches sections from the nav and reflects it in the URL", async () => {
    renderApp("/settings");
    const dialog = await screen.findByRole("dialog", { name: /settings/i });
    // Default landing is the first section, Templates.
    expect(
      within(dialog).getByRole("tab", { name: "Templates" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await within(dialog).findByRole("heading", { name: "Built-in" }),
    ).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("tab", { name: "General" }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?tab=general",
    );
    // General owns appearance + the absorbed About content.
    expect(
      await within(dialog).findByRole("heading", { name: /appearance/i }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/source code/i),
    ).toBeInTheDocument();
  });

  it("closes when the backdrop is clicked", async () => {
    renderApp("/");
    await screen.findByRole("button", { name: /new note/i });
    await openSettingsFromSidebar();

    await userEvent.click(screen.getByTestId("settings-backdrop"));

    expect(
      screen.queryByRole("dialog", { name: /settings/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });
});
