// The settings dialog's information architecture: sections in three groups.
// `?tab=` in the URL stays the source of truth; legacy tab ids from old deep
// links resolve to their new home so none of them 404.

import {
  AudioLines,
  BookA,
  CalendarDays,
  LayoutTemplate,
  Mic,
  MessageCircle,
  Settings2,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";

export type SectionId =
  | "templates"
  | "vocabulary"
  | "recording"
  | "calendar"
  | "transcription"
  | "summaries"
  | "chat"
  | "account"
  | "general";

export type SectionSpec = { id: SectionId; label: MessageDescriptor; icon: LucideIcon };

export const SECTION_GROUPS: { label: MessageDescriptor; sections: SectionSpec[] }[] = [
  {
    label: msg`Content`,
    sections: [
      { id: "templates", label: msg`Templates`, icon: LayoutTemplate },
      { id: "vocabulary", label: msg`Vocabulary`, icon: BookA },
    ],
  },
  {
    label: msg`Setup`,
    sections: [
      { id: "recording", label: msg`Recording`, icon: Mic },
      { id: "calendar", label: msg`Calendar`, icon: CalendarDays },
      { id: "transcription", label: msg`Transcription`, icon: AudioLines },
      { id: "summaries", label: msg`Summaries`, icon: Sparkles },
      { id: "chat", label: msg`Chat`, icon: MessageCircle },
    ],
  },
  {
    label: msg`Account`,
    sections: [
      { id: "account", label: msg`Account`, icon: UserRound },
      { id: "general", label: msg`General`, icon: Settings2 },
    ],
  },
];

export const SECTIONS: SectionSpec[] = SECTION_GROUPS.flatMap((g) => g.sections);

const LEGACY_TAB_MAP: Record<string, SectionId> = {
  about: "general",
  organization: "account",
  keys: "transcription",
  summary: "summaries",
  prompts: "templates",
  "summary-prompts": "templates",
  "custom-vocabulary": "vocabulary",
};

export function resolveSectionId(tab: string | null): SectionId {
  if (tab && SECTIONS.some((s) => s.id === tab)) return tab as SectionId;
  if (tab && tab in LEGACY_TAB_MAP) return LEGACY_TAB_MAP[tab];
  return SECTIONS[0].id;
}
