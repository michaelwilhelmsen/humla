import { t } from "@lingui/core/macro";
import type { Step } from "./ipc";

/**
 * What each named step of a chain is called. One map, because the stop and the
 * replay draw from one `Step` vocabulary — a user who stops a recording and a
 * user who presses Transcribe are watching the same work. It is shared with the
 * note grid's activity line for the same reason: the bar and the card must not
 * name the same step differently. Labels stay short: the row they sit in has
 * only a few pixels of slack. These are bare names, for placeholders in a
 * longer line; `inProgress` is the line on its own.
 */
export const STEP_LABELS: Record<Step, string> = {
  get transcribing() {
    return t`Transcribing`;
  },
  get saving_audio() {
    return t`Saving audio`;
  },
  get removing_echo() {
    return t`Removing echo`;
  },
  get diarizing() {
    return t`Identifying speakers`;
  },
  get writing_playback() {
    return t`Writing playback`;
  },
  get matching_speakers() {
    return t`Matching speakers`;
  },
};

/** A step's name as a line of its own, while it runs. */
export function inProgress(label: string): string {
  return t({ message: `${label}…`, comment: "A step that is running, e.g. Transcribing…" });
}
