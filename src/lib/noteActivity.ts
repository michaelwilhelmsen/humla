import { t } from "@lingui/core/macro";
import { STEP_LABELS, inProgress } from "./recordingSteps";
import type { RecordingState } from "./store";

/** What a note card's state line says instead of its static state, while
    something is happening to that note. */
/** `timed`: the store's capture clock is this note's, so the card shows it beside the label. */
export type NoteActivity = { label: string; color: string; animated: boolean; timed: boolean };

/** The slices of the recording store an activity can be read from. */
export type ActivitySlices = Pick<
  RecordingState,
  "status" | "transcribing" | "diarizing" | "summarizing"
>;

const RECORD = "var(--color-record)";
const INTERACTIVE = "var(--color-interactive)";

/**
 * What is happening to one note right now, or null when nothing is.
 *
 * First match wins, coarsest first: a live capture is the note's whole state,
 * and the per-note background passes below it can only be true of a note that
 * is not being recorded. Red is the capture itself; everything after it is
 * work over audio that already exists.
 *
 * A paused capture is frozen rather than pulsing, the way the bar's timer is.
 * `titling` is deliberately absent — it is sub-second, and a label that flashes
 * is worse than none.
 */
export function noteActivity(noteId: string, s: ActivitySlices): NoteActivity | null {
  if (s.status.noteId === noteId) {
    switch (s.status.phase) {
      case "starting":
        return { label: t`Starting…`, color: RECORD, animated: true, timed: true };
      case "recording":
        return { label: t`Recording`, color: RECORD, animated: true, timed: true };
      case "paused":
        return { label: t`Paused`, color: "var(--color-text-muted)", animated: false, timed: true };
      case "stopping":
        return { label: t`Finishing transcript…`, color: INTERACTIVE, animated: true, timed: true };
      case "diarizing":
        return {
          label: inProgress(STEP_LABELS[s.status.step ?? "diarizing"]),
          color: INTERACTIVE,
          animated: true,
          timed: true,
        };
      case "importing":
        return { label: t`Transcribing audio…`, color: INTERACTIVE, animated: true, timed: false };
    }
  }
  const run = s.transcribing[noteId];
  if (run) {
    return {
      label: inProgress(STEP_LABELS[run.step ?? "transcribing"]),
      color: INTERACTIVE,
      animated: true,
      timed: false,
    };
  }
  if (s.diarizing[noteId]) {
    return { label: t`Identifying speakers…`, color: INTERACTIVE, animated: true, timed: false };
  }
  if (s.summarizing[noteId]) {
    return { label: t`Summarizing…`, color: INTERACTIVE, animated: true, timed: false };
  }
  return null;
}
