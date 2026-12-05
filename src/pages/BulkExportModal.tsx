import { useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ipc, type ExportFormat, type Note } from "../lib/ipc";
import { buildExportFilenames } from "../lib/exportFilenames";
import { parseTranscriptView, type TranscriptView } from "../lib/cleanView";
import { useLiveSetting } from "../lib/settingsBus";
import { useRecordingStore } from "../lib/store";
import { Check, FORMATS, hasText, slug } from "./ExportModal";
import { Modal } from "./settings/components/Modal";
import { Segmented } from "./settings/components/Segmented";
import { Toggle } from "./settings/components/Toggle";
import { Btn } from "./settings/components/Btn";

export function BulkExportModal({
  notes,
  open,
  onClose,
  onExported,
}: {
  notes: Note[];
  open: boolean;
  onClose: () => void;
  onExported: () => void;
}) {
  const pushError = useRecordingStore((s) => s.pushError);
  const hasSummary = notes.some((n) => n.summary.trim() !== "");
  const hasTranscript = notes.some((n) => n.transcript.trim() !== "");
  const hasNotes = notes.some((n) => hasText(n.body));

  const [format, setFormat] = useState<ExportFormat>("markdown");
  const [includeSummary, setIncludeSummary] = useState(true);
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeSpeakerLabels, setIncludeSpeakerLabels] = useState(true);
  const [busy, setBusy] = useState(false);

  const readerView = parseTranscriptView(useLiveSetting("transcript_view"));
  const [version, setVersion] = useState<TranscriptView | null>(null);
  const transcriptVersion = version ?? readerView;

  const nothingSelected =
    !(includeSummary && hasSummary) &&
    !(includeTranscript && hasTranscript) &&
    !(includeNotes && hasNotes);

  async function onExport() {
    if (notes.length === 0) return;
    setBusy(true);
    try {
      const { filter, extensions } = FORMATS[format];
      const ext = extensions[0];
      const specBase = {
        format,
        includeSummary: includeSummary && hasSummary,
        includeTranscript: includeTranscript && hasTranscript,
        includeNotes: includeNotes && hasNotes,
        includeSpeakerLabels,
        cleanTranscript: transcriptVersion === "clean",
      };

      if (notes.length === 1) {
        const note = notes[0];
        const path = await saveDialog({
          defaultPath: `${slug(note.title)}.${ext}`,
          filters: [{ name: filter, extensions }],
        });
        if (!path) return;
        await ipc.exportNote(note.id, { path, ...specBase });
        onExported();
        onClose();
        return;
      }

      const dir = await openDialog({
        directory: true,
        multiple: false,
        title: "Choose export folder",
      });
      if (!dir || Array.isArray(dir)) return;

      const baseDir = dir.replace(/\/+$/, "");
      const filenames = buildExportFilenames(notes, ext);
      for (const note of notes) {
        const filename = filenames.get(note.id) ?? `${slug(note.title)}.${ext}`;
        try {
          await ipc.exportNote(note.id, { path: `${baseDir}/${filename}`, ...specBase });
        } catch (e) {
          const title = note.title.trim() || "Untitled";
          pushError({ noteId: note.id, message: `Couldn't export "${title}": ${String(e)}`, kind: "export" });
          return;
        }
      }
      onExported();
      onClose();
    } catch (e) {
      pushError({ noteId: notes[0]?.id ?? null, message: String(e), kind: "export" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={notes.length === 1 ? "Export note" : `Export ${notes.length} notes`}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <div className="nd-label">Include</div>
          <Check
            checked={includeSummary && hasSummary}
            disabled={!hasSummary}
            onChange={setIncludeSummary}
            label="Summary"
            hint={hasSummary ? undefined : "empty"}
          />
          <Check
            checked={includeTranscript && hasTranscript}
            disabled={!hasTranscript}
            onChange={setIncludeTranscript}
            label="Transcript"
            hint={hasTranscript ? undefined : "empty"}
          />
          <Check
            checked={includeNotes && hasNotes}
            disabled={!hasNotes}
            onChange={setIncludeNotes}
            label="Notes"
            hint={hasNotes ? undefined : "empty"}
          />
        </div>

        {hasTranscript && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm">Transcript</span>
            <Segmented<TranscriptView>
              label="Transcript version"
              value={transcriptVersion}
              onChange={setVersion}
              options={[
                { value: "clean", label: "Clean" },
                { value: "verbatim", label: "Verbatim" },
              ]}
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <span className="text-sm">Speaker labels in transcript</span>
          <Toggle
            checked={includeSpeakerLabels}
            onChange={setIncludeSpeakerLabels}
            disabled={!(includeTranscript && hasTranscript)}
            label="Include speaker labels in transcript"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-sm">Format</span>
          <Segmented<ExportFormat>
            label="Export format"
            value={format}
            onChange={setFormat}
            options={(Object.keys(FORMATS) as ExportFormat[]).map((value) => ({
              value,
              label: FORMATS[value].label,
            }))}
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Btn onClick={onClose} disabled={busy}>
            Cancel
          </Btn>
          <Btn onClick={onExport} disabled={nothingSelected || busy}>
            {busy ? "Exporting…" : "Export…"}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
