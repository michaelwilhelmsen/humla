import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockTauri } from "../test/tauri";
import { ExportModal } from "./ExportModal";
import { DISCONNECTED, useCloudStore, type CloudWorkspace } from "../lib/cloud";
import { useRecordingStore } from "../lib/store";
import type { ExportSpec, Note } from "../lib/ipc";

function makeNote(over: Partial<Note> = {}): Note {
  return {
    id: "n1",
    title: "Weekly Sync",
    body: "<p>Some typed notes</p>",
    transcript: "You: hello\nSpeaker 1: hi there",
    summary: "- Ship v1",
    audio_path: null,
    summary_preset: "meeting",
    folder_id: null,
    language: "en",
    summary_provider: "",
    expected_speakers: null,
    detected_language: null,
    created_at: 0,
    updated_at: 0,
    owner: "",
    workspace_id: "",
    private: false,
    shared_with: [],
    ...over,
  };
}

// Wires the native save panel to a fixed path and records the export invoke.
function setup(
  over: Partial<Note> = {},
  savePath: string | null = "/Users/me/weekly-sync.md",
  flushEdits: () => Promise<void> = () => Promise.resolve(),
  cleanParagraphs = false,
) {
  const exportSpy = vi.fn();
  mockTauri({
    "plugin:dialog|save": () => savePath,
    note_clean_view: () => ({
      takes: [
        {
          sessionId: "s1",
          items: cleanParagraphs
            ? [{ kind: "turn", id: "t1", speaker: "You", text: "Hello.", startMs: 0, edited: false }]
            : [],
          stale: false,
        },
      ],
      words: 4,
      cleanedWords: cleanParagraphs ? 4 : 0,
      edited: 0,
      unreadable: false,
    }),
    export_note: (args) => {
      exportSpy(args);
      return undefined;
    },
  });
  const onClose = vi.fn();
  const onCreateTeam = vi.fn();
  render(
    <ExportModal
      note={makeNote(over)}
      open
      onClose={onClose}
      onCreateTeam={onCreateTeam}
      flushEdits={flushEdits}
    />,
  );
  return { exportSpy, onClose, onCreateTeam };
}

const HINT = /A team workspace syncs notes to teammates/;

beforeEach(() => {
  localStorage.clear();
  // Default: Personal, which is the only state the team hint appears in.
  useCloudStore.setState({ status: { ...DISCONNECTED, configured: true } });
});

describe("ExportModal", () => {
  it("defaults to Summary + Transcript checked, Notes off", () => {
    setup();
    const summary = screen.getByRole("checkbox", { name: "Summary" });
    const transcript = screen.getByRole("checkbox", { name: "Transcript" });
    const notes = screen.getByRole("checkbox", { name: "Notes" });
    expect(summary).toBeChecked();
    expect(transcript).toBeChecked();
    expect(notes).not.toBeChecked();
  });

  it("exports with the chosen path and default spec", async () => {
    const { exportSpy, onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect(exportSpy).toHaveBeenCalledWith({
      noteId: "n1",
      spec: {
        path: "/Users/me/weekly-sync.md",
        format: "markdown",
        includeSummary: true,
        includeTranscript: true,
        includeNotes: false,
        includeSpeakerLabels: true,
        cleanTranscript: false,
      },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("waits for the note's queued edits to save before exporting", async () => {
    // `export_note` reads the note from the database, so an edit still in the
    // autosave queue would be missing from the file.
    let saved!: () => void;
    const flushEdits = vi.fn(() => new Promise<void>((resolve) => (saved = resolve)));
    const { exportSpy } = setup({}, "/Users/me/weekly-sync.md", flushEdits);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(flushEdits).toHaveBeenCalledTimes(1));
    expect(exportSpy).not.toHaveBeenCalled();
    saved();
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
  });

  it("does not export a stale copy when the queued edits fail to save", async () => {
    const { exportSpy, onClose } = setup({}, "/Users/me/weekly-sync.md", () =>
      Promise.reject(new Error("database is locked")),
    );
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() =>
      expect(useRecordingStore.getState().errors.at(-1)).toMatchObject({
        kind: "export",
        message: "database is locked",
      }),
    );
    expect(exportSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("carries the speaker-labels toggle and format into the spec", async () => {
    const { exportSpy } = setup();
    await userEvent.click(
      screen.getByRole("switch", { name: "Include speaker labels in transcript" }),
    );
    await userEvent.click(screen.getByRole("radio", { name: "Plain text" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    const spec = (exportSpy.mock.calls[0]![0] as { spec: ExportSpec }).spec;
    expect(spec.includeSpeakerLabels).toBe(false);
    expect(spec.format).toBe("txt");
  });

  it("offers the clean transcript only when the note has one, on the reader's view", async () => {
    const { exportSpy } = setup({}, "/Users/me/weekly-sync.md", () => Promise.resolve(), true);
    const clean = await screen.findByRole("radio", { name: "Clean" });
    expect(clean).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect((exportSpy.mock.calls[0]![0] as { spec: ExportSpec }).spec.cleanTranscript).toBe(true);
  });

  it("exports verbatim from a note with no clean paragraphs", async () => {
    const { exportSpy } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("radio", { name: "Clean" })).toBeNull();
    expect((exportSpy.mock.calls[0]![0] as { spec: ExportSpec }).spec.cleanTranscript).toBe(false);
  });

  it("offers PDF and proposes a .pdf file for it", async () => {
    const saveSpy = vi.fn((_args: unknown) => "/Users/me/weekly-sync.pdf");
    const exportSpy = vi.fn();
    mockTauri({
      "plugin:dialog|save": (args) => saveSpy(args),
      export_note: (args) => exportSpy(args),
    });
    render(
      <ExportModal
        note={makeNote()}
        open
        onClose={vi.fn()}
        onCreateTeam={vi.fn()}
        flushEdits={() => Promise.resolve()}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "PDF" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0]![0]).toMatchObject({
      options: { defaultPath: "weekly-sync.pdf", filters: [{ extensions: ["pdf"] }] },
    });
    expect((exportSpy.mock.calls[0]![0] as { spec: ExportSpec }).spec.format).toBe("pdf");
  });

  it("selecting Notes includes it in the spec", async () => {
    const { exportSpy } = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: "Notes" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
    expect((exportSpy.mock.calls[0]![0] as { spec: ExportSpec }).spec.includeNotes).toBe(true);
  });

  it("does not export when the save panel is cancelled", async () => {
    const { exportSpy, onClose } = setup({}, null);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    // Give the async handler a chance to run.
    await new Promise((r) => setTimeout(r, 0));
    expect(exportSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("disables empty content and the export button when nothing is exportable", () => {
    setup({ summary: "", transcript: "", body: "<p></p>" });
    expect(screen.getByRole("checkbox", { name: /Summary/ })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Transcript/ })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Notes/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Export…" })).toBeDisabled();
  });
  it("shows transcript options only when exporting the transcript", async () => {
    setup({}, null, undefined, true);
    const transcript = screen.getByRole("checkbox", { name: "Transcript" });
    await screen.findByRole("radiogroup", { name: "Transcript version" });
    await userEvent.click(transcript);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Transcript version" })).toBeNull();
    await userEvent.click(transcript);
    expect(screen.getByRole("switch")).toBeChecked();
  });
});

describe("the export modal's team hint", () => {
  const ACME: CloudWorkspace = { id: "w1", name: "Acme", role: "owner", plan_status: "active" };

  it("appears on Personal, where exporting is how a note reaches a person", () => {
    setup();
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it("stays quiet for someone already in a workspace", () => {
    useCloudStore.setState({
      status: {
        ...DISCONNECTED,
        configured: true,
        logged_in: true,
        workspaces: [ACME],
        current_workspace: ACME,
      },
    });
    setup();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("hands straight to the create sheet instead of pointing at Settings", async () => {
    // The hint catches someone mid-intent; spending that on "go find it in
    // Settings" is how a hint becomes noise.
    const { onClose, onCreateTeam } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Create one" }));
    expect(onCreateTeam).toHaveBeenCalled();
    // Closed first: the sheet is the parent's, and this modal is on its way out.
    expect(onClose).toHaveBeenCalled();
  });

  it("dismisses for good — and stays gone on the next export", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /dismiss team workspace hint/i }));
    expect(screen.queryByText(HINT)).toBeNull();
    // A fresh mount reads the persisted flag instead of starting over.
    setup();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("never gets in the way of the export it is attached to", async () => {
    const { exportSpy } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => expect(exportSpy).toHaveBeenCalled());
  });
});
