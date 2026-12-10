// Canned chat prompts, surfaced from the composer by typing "/" (issue #80), to
// show a first-time user what chat can do.

import { t } from "@lingui/core/macro";
import type { ChatTarget } from "./chatTarget";

export type ChatPrompt = {
  /** Shown in the popover row. */
  label: string;
  /** One-line explanation under the label. */
  description: string;
  /** What actually gets sent. It lands in the composer as the user's own
   *  question, so it is in the interface language like anything they type. */
  prompt: string;
};

// Note-scoped prompts, for the Chat tab of a Note: answerable from the anchor
// note's own grounding.
export const NOTE_PROMPTS: ChatPrompt[] = [
  {
    get label() {
      return t`Key decisions`;
    },
    get description() {
      return t`What this meeting actually settled`;
    },
    get prompt() {
      return t`What was decided in this meeting?`;
    },
  },
  {
    get label() {
      return t`Action items`;
    },
    get description() {
      return t`Who agreed to do what`;
    },
    get prompt() {
      return t`What action items came out of this, and who owns them?`;
    },
  },
  {
    get label() {
      return t`What I missed`;
    },
    get description() {
      return t`Discussed out loud but not in your notes`;
    },
    get prompt() {
      return t`Summarise anything discussed that isn't in my typed notes.`;
    },
  },
  {
    get label() {
      return t`Open questions`;
    },
    get description() {
      return t`Raised but left unresolved`;
    },
    get prompt() {
      return t`What was raised but left unresolved?`;
    },
  },
];

// Library-scoped prompts, for the `/chat` surface (issue #95): each spans notes,
// which a single note's grounding can't answer. "Client status" is the only
// hint that chat can narrow by client.
export const LIBRARY_PROMPTS: ChatPrompt[] = [
  {
    // Asks what needs attention, so the model filters rather than lists
    // everything.
    get label() {
      return t`Needs my attention`;
    },
    get description() {
      return t`Unresolved, blocked, or waiting on you`;
    },
    get prompt() {
      return t`Review my meetings from the last 30 days and tell me what needs my attention now — not everything that happened. Focus on unresolved commitments, blocked work, decisions waiting for me, deadlines, contradictions, and issues that keep coming back. Cite the meeting for each item.`;
    },
  },
  {
    get label() {
      return t`Weekly recap`;
    },
    get description() {
      return t`This week across your meetings`;
    },
    get prompt() {
      return t`Recap this week across my meetings.`;
    },
  },
  {
    get label() {
      return t`Client status`;
    },
    get description() {
      return t`Latest per client you've met`;
    },
    get prompt() {
      return t`What's the latest for each client I've met recently?`;
    },
  },
  {
    get label() {
      return t`Decisions log`;
    },
    get description() {
      return t`What was decided, and where`;
    },
    get prompt() {
      return t`What decisions were made recently, and where?`;
    },
  },
];

/** The prompt set a pane offers: note-scoped for a Note's Chat tab, library-wide
 *  for `/chat`. One switch on the target, so neither call site can pick the set
 *  that doesn't match what it can actually answer. */
export function promptsFor(target: ChatTarget): ChatPrompt[] {
  return target.kind === "global" ? LIBRARY_PROMPTS : NOTE_PROMPTS;
}

/**
 * Whether typing this key in the composer should open the prompt picker.
 *
 * Only on an empty input: a slash typed mid-sentence ("and/or", a file path) is
 * a literal character and must never be hijacked.
 */
export function opensPromptPicker(key: string, input: string): boolean {
  return key === "/" && input.length === 0;
}
