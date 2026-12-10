import { plural, t } from "@lingui/core/macro";

// The counts a note's speaker chip offers. The list reaches past what Nemotron 3
// tells apart, because a count above that sends the note to community-1.
const MAX_SPEAKER_COUNT = 12;

export function speakerCountLabel(n: number): string {
  return plural(n, { one: "# speaker", other: "# speakers" });
}

/** Picker values are strings, so "0" stands in for Auto (no count). Labels are
 *  getters, so each read is in the language in force. */
export const SPEAKER_COUNT_OPTIONS: { value: string; readonly label: string }[] = [
  {
    value: "0",
    get label() {
      return t({ message: "Auto", comment: "Speaker count: let diarization decide" });
    },
  },
  ...Array.from({ length: MAX_SPEAKER_COUNT }, (_, i) => ({
    value: String(i + 1),
    get label() {
      return speakerCountLabel(i + 1);
    },
  })),
];
