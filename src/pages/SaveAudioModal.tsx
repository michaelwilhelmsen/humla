import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc, type AudioFormat, type Note, type TakeAudio } from "../lib/ipc";
import { useRecordingStore } from "../lib/store";
import { failure } from "../lib/commandError";
import { useNoteOrgPolicy } from "../lib/orgPolicy";
import { formatDurationWords, sessionTitle } from "../lib/sessions";
import { slug } from "./ExportModal";
import { Modal } from "./settings/components/Modal";
import { Segmented } from "./settings/components/Segmented";

// ⋯ → Save audio… (#224). A note's audio lives under
// `recordings/<note id>/<take id>/playback.m4a`, which nobody can be expected to
// find, so this saves it wherever the user picks: every take joined in order
// into one file, since what they want is "the meeting", not a folder of takes.
//
// Its own sheet rather than a checkbox in Export: Export writes one document
// through one save panel, and audio is a second file of a different kind.
//
// It lists what it would save before it asks where, take by take, because a
// take's audio can be gone (retention off, "Delete stored audio…", a
// teammate's take that never downloaded) and a file quietly missing two of
// three takes reads as a bug. A list says which one is missing at a glance,
// where a sentence had to be read and counted.
const FORMATS: Record<AudioFormat, { label: string; filter: MessageDescriptor }> = {
  m4a: { label: "M4A", filter: msg`M4A audio` },
  wav: { label: "WAV", filter: msg`WAV audio` },
};

function TakeRow({ label, value, missing, total }: {
  label: string;
  value: string;
  missing?: boolean;
  total?: boolean;
}) {
  const { t } = useLingui();
  return (
    <li
      className={
        "flex items-baseline justify-between gap-4 py-1.5 text-sm" +
        (total ? " font-medium border-t border-[var(--color-line)] mt-1 pt-2.5" : "")
      }
    >
      <span className={missing ? "text-[var(--color-text-muted)]" : undefined}>{label}</span>
      <span
        className={"tabular-nums " + (missing ? "text-[var(--color-text-muted)]" : "")}
        title={missing ? t`Not stored on this Mac, so the file leaves it out` : undefined}
      >
        {value}
      </span>
    </li>
  );
}

export function SaveAudioModal({
  note,
  open,
  onClose,
  keepAudio,
}: {
  note: Note;
  open: boolean;
  onClose: () => void;
  /** The device's retention setting, for why a note has no audio. */
  keepAudio: boolean;
}) {
  const { t, i18n } = useLingui();
  const pushError = useRecordingStore((s) => s.pushError);
  const audioForbidden = useNoteOrgPolicy(note.workspace_id).policy.audio_forbidden;
  const [takes, setTakes] = useState<TakeAudio[] | null>(null);
  const [format, setFormat] = useState<AudioFormat>("m4a");
  const [busy, setBusy] = useState(false);

  // Asked on every open: a take can finish or lose its audio in between.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setTakes(null);
    ipc.noteAudioExportInfo(note.id).then(
      (info) => !cancelled && setTakes(info),
      () => !cancelled && setTakes([]),
    );
    return () => {
      cancelled = true;
    };
  }, [open, note.id]);

  const saved = (takes ?? []).filter((take) => take.durationMs !== null);
  const hasAudio = saved.length > 0;
  const totalMs = saved.reduce((sum, take) => sum + (take.durationMs ?? 0), 0);

  async function onSave() {
    setBusy(true);
    try {
      const path = await save({
        defaultPath: `${slug(note.title)}.${format}`,
        filters: [{ name: i18n._(FORMATS[format].filter), extensions: [format] }],
      });
      if (!path) return; // user cancelled the panel
      await ipc.exportNoteAudio(note.id, { path, format });
      onClose();
    } catch (e) {
      pushError({ noteId: note.id, ...failure(e), kind: "export" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t`Save audio`} size="sm">
      {/* Nothing until the answer is in: the sheet moves focus to its first
          control on open, and a Close standing in for the row would keep it
          once Save… and the format appear. */}
      {takes && (
        <div className="flex flex-col gap-4">
          {takes.length === 0 ? (
            <p className="text-sm">
              <Trans>Nothing has been recorded on this note.</Trans>
            </p>
          ) : (
            <ul aria-label={t`Recordings`} className="flex flex-col">
              {takes.map((take) => (
                <TakeRow
                  key={take.index}
                  label={sessionTitle(take.index)}
                  value={take.durationMs === null ? t`Missing` : formatDurationWords(take.durationMs)}
                  missing={take.durationMs === null}
                />
              ))}
              {/* What the one file will run to — only worth a row once there
                  is more than one take to add up. */}
              {hasAudio && takes.length > 1 && (
                <TakeRow label={t`Total`} value={formatDurationWords(totalMs)} total />
              )}
            </ul>
          )}

          {takes.length > 0 && !hasAudio && !keepAudio && !audioForbidden && (
            <p className="text-xs text-[var(--color-text-muted)]">
              <Trans>
                Turn on Keep recorded audio in Settings → Recording to keep the audio of your next
                recording.
              </Trans>
            </p>
          )}

          {hasAudio && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm">
                <Trans>Format</Trans>
              </span>
              <Segmented<AudioFormat>
                label={t`Audio format`}
                value={format}
                onChange={setFormat}
                options={(Object.keys(FORMATS) as AudioFormat[]).map((value) => ({
                  value,
                  label: FORMATS[value].label,
                }))}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="nd-btn" onClick={onClose}>{hasAudio ? t`Cancel` : t`Close`}</button>
            {hasAudio && (
              <button type="button" className="nd-btn nd-btn-primary" onClick={onSave} disabled={busy}>
                {busy ? t`Saving…` : t`Save…`}
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
