// Visual-check harness (dev only, never bundled into the app — `mock.html` is
// not an entry in the Tauri build). Renders real components against a mocked
// Tauri IPC so layout, spacing and token usage can be eyeballed in a browser.
// Unit tests assert behaviour; this catches the things jsdom cannot see —
// unlayered utilities losing to Tailwind, hints stacking into a wall of text,
// a control that renders but is invisible.
//
// Pick a scenario with ?case=<name>. Add scenarios to CASES below. Each one
// names the step to render and the IPC answers that put it in the state under
// review, so scenarios from past reviews stay runnable as the harness moves on
// to the next step.
import ReactDOM from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { StrictMode, useState } from "react";
import { mockIPC } from "@tauri-apps/api/mocks";
import { I18nProvider } from "@lingui/react";
import { i18n } from "@lingui/core";
import { activateLocale, isInterfaceLocale, type InterfaceLocale } from "./lib/locale";
import {
  Check,
  Copy,
  FileText as Files,
  Folder as FolderIcon,
  MessageCircle,
  MessageSquare,
  Search,
} from "lucide-react";
import App from "./App";
import { mockTauri } from "./test/tauri";
import { makeNote } from "./test/fixtures";
import { CommandSnippet } from "./components/CommandSnippet";
import { ChatPanel } from "./components/ChatPanel";
import { RecordingBar } from "./components/RecordingBar";
import { useNotesStore, useRecordingStore, type ReplayRun } from "./lib/store";
import { Segmented } from "./pages/settings/components/Segmented";
import { Toggle } from "./pages/settings/components/Toggle";
import { NoteTitleBox, NoteToolbar, PanelEmpty, TranscriptEditor, TranscriptPlayer } from "./pages/Note";
import { IntegrationsSection } from "./pages/settings/tabs/Integrations";
import { CopilotCard } from "./components/provider/CopilotCard";
import { useCopilotStatus } from "./components/provider/useCopilot";
import { SendToWebhookModal } from "./pages/SendToWebhookModal";
import { ExportModal } from "./pages/ExportModal";
import { SaveAudioModal } from "./pages/SaveAudioModal";
import { ChatTab } from "./pages/settings/tabs/Chat";
import { SummaryTab } from "./pages/settings/tabs/Summary";
import { RecordingSection } from "./pages/settings/tabs/Recording";
import { TranscriptionTab } from "./pages/settings/tabs/Transcription";
import { useNemotronOffer, type NemotronOfferState } from "./lib/nemotronOffer";
import { useSettings } from "./pages/settings/useSettings";
import { NewWorkspaceModal } from "./components/NewWorkspaceModal";
import { DISCONNECTED, useCloudStore, type CloudStatus, type CloudWorkspace } from "./lib/cloud";
import { DEFAULTS, type EditableKey } from "./pages/settings/types";
import { SummaryStep } from "./pages/onboarding/steps/Summary";
import { PermissionsStep } from "./pages/onboarding/steps/Permissions";
import { MeetingsStep } from "./pages/onboarding/steps/Meetings";
import { Permissions } from "./components/Permissions";
import { Section } from "./pages/settings/components/Section";
import { TranscriptionStep } from "./pages/onboarding/steps/Transcription";
import { STEP_ORDER, type StepContext, type StepId } from "./pages/onboarding/types";
import type { CalendarAccount, CalendarMeeting, CleanItem, CleanView, DiarizeEngine, Note, NoteMeeting, PermissionStatus, ProviderConfig, RecordingStatus, Step, TimelineEntry, UpNext, WindowNotification } from "./lib/ipc";
import { DEMO_CLIENTS, DEMO_FOLDERS, demoNotes } from "./test/noteLibrary";

import { DEMO_RECOVERY_CODES, DEMO_TWO_FACTOR_SETUP } from "./test/twoFactorFixtures";
// Mirrors src/main.tsx — every theme's typeface, so a scenario reviewed under
// `?palette=<id>` renders in that design's face rather than falling back.
import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/hanken-grotesk/700.css";
import "@fontsource/dm-mono/400.css";
import "./styles/globals.css";

const LONG_NOTE: Note = (() => {
  const speakers = ["Michael", "Hege", "Ola Berg", "Kari Nordvik"];
  return {
    ...demoNotes()[0],
    id: "long-budget",
    title: "Budsjettgjennomgang, hele året",
    body: "<p>Gå gjennom budsjett for hvert kvartal.</p>",
    summary: "Vi gikk gjennom budsjett og prognoser for alle avdelinger.",
    transcript: Array.from(
      { length: 4000 },
      (_, i) =>
        `${speakers[i % 4]}: ${i % 50 === 0 ? "Budsjett" : "Neste punkt"} på linje ${i}, vi ser på tallene en gang til.`,
    ).join("\n"),
  };
})();

type Handler = (args: unknown) => unknown;
// A scenario carries everything that varies between steps — which step it is
// and how to render it — so adding a third step means writing one more
// `*Case` builder, not extending a union and every switch on it. The wizard
// position is derived from STEP_ORDER rather than written down, so a step
// moving in the real wizard can't leave the harness claiming the old slot.
// `step` is what the onboarding wrapper needs; a scenario for a component that
// isn't a wizard step leaves it off. `wrap` is the container the scenario is
// rendered into — a function rather than a named variant, so a new kind of
// scenario is still one more builder and never a union with a switch on it
// (see the file header).
type Scenario = {
  step?: StepId;
  wrap?: (node: React.ReactNode) => React.ReactNode;
  render: (ctx: StepContext) => React.ReactNode;
  ipc: Record<string, Handler>;
  /** Renders the whole app at this route instead of one component, against the
      unit tests' own "empty but healthy" IPC defaults (`mockTauri`). For a
      question a single component can't answer — a panel's controls sitting in
      the panel, beside the pickers and the chrome they compete with. Costs a
      much bigger IPC surface, so it is the exception, not the pattern. */
  route?: string;
  /** Store state to seed before the first render, for a scenario whose subject
      is a transient the IPC defaults can't produce — a capture mid-stop, say. */
  seed?: () => void;
};

// ---- #147 axis: which Ollama models are installed --------------------------
function summaryCase(installed: string[] | "unreachable"): Scenario {
  return {
    step: "summary",
    render: (ctx) => <SummaryStep ctx={ctx} />,
    ipc: {
      local_llm_list_models: () => {
        if (installed === "unreachable") throw new Error("connection refused");
        return installed;
      },
      provider_key_get: () => null, // no OpenAI key → neutral framing
    },
  };
}

// ---- #149 axis: what a returning user's stored config resumes onto ---------
// The step pre-selects a card from `transcribe_config`, but only counts a
// cloud default as chosen once its key is present (see transcribeDefault.ts),
// so keyless-openai must look exactly like a fresh install.
function resumeCase(
  def: ProviderConfig | null,
  keys: Record<string, string> = {},
): Scenario {
  return {
    step: "transcription",
    render: (ctx) => <TranscriptionStep ctx={ctx} />,
    ipc: {
      get_transcribe_config: () => (def ? { default: def, per_language: {} } : null),
      provider_key_get: (args) => keys[(args as { provider: string }).provider] ?? null,
      provider_key_test: () => ({ ok: true, status: 200, error: null }),
      local_models: () => [
        {
          id: "large-v3-turbo-q5",
          label: "Large v3 Turbo",
          sizeBytesHint: 574_000_000,
          kind: "multilingual",
          languages: [],
          languageCount: 99,
          detectsLanguage: true,
          engine: "whisper",
          downloaded: false,
          sizeBytes: null,
          path: null,
        },
      ],
      system_arch: () => "aarch64",
      diarize_status: () => ({ downloaded: true, needsWarmUp: false, warmUpError: null, sizeBytes: 30_000_000, path: "/x" }),
    },
  };
}

// ---- #168 axis: the free-text transcript editor's mode header --------------
// The panel wrapper mirrors the real Transcript tab (Note.tsx: the
// `flex-1 min-h-0 flex flex-col px-4 py-4` column inside the right context
// panel) — the editor sizes itself against that column, so a plain block
// wrapper would collapse it and read as a layout bug in the component.
function transcriptCase(disabled: boolean): Scenario {
  return {
    wrap: (node) => (
      <div className="flex-1 min-h-0 flex justify-center px-6 py-8">
        <div className="w-full max-w-[420px] rounded-[var(--radius-card)] bg-[var(--color-surface)] flex flex-col min-h-0 px-4 py-4">
          {node}
        </div>
      </div>
    ),
    render: () => <TranscriptEditorHarness disabled={disabled} />,
    ipc: {},
  };
}

function TranscriptEditorHarness({ disabled }: { disabled: boolean }) {
  const [text, setText] = useState(
    "Michael: Skal vi ta gjennomgangen nå?\nHege: Ja, jeg har notatene klare.\nMichael: Bra — da starter vi med tallene fra forrige kvartal.",
  );
  return (
    <TranscriptEditor
      value={text}
      onChange={setText}
      disabled={disabled}
      fill
      bottomAligned={false}
    />
  );
}

// ---- #170 axis: per-turn editing on a timeline-backed note ----------------
// The reader renders from the timeline, so editing must too. What needs eyes:
// the hover pencil sitting beside the delete ×, and the open textarea keeping
// the turn's place in the flow instead of jumping the page.
// `width` is the CONTEXT PANEL, which the user drags — `PANEL_FLOOR` (260) to
// `PANEL_MAX` (720), per Note.tsx. This card was pinned at 420 for a long time,
// which is how a turn's edit box shipped at a width that only looked right
// there (#176): judge the reader at the bounds, not at one comfortable middle.
function playerCase(disabled: boolean, width = 420, longNames = false, takes = 1): Scenario {
  return {
    wrap: (node) => (
      <div className="flex-1 min-h-0 flex justify-center px-6 py-8">
        <div
          className="w-full rounded-[var(--radius-card)] bg-[var(--color-surface)] flex flex-col min-h-0 px-4 py-4"
          style={{ maxWidth: width }}
        >
          {node}
        </div>
      </div>
    ),
    render: () => <TranscriptPlayerHarness disabled={disabled} longNames={longNames} takes={takes} />,
    ipc: {
      note_session_playback_path: () => null,
      note_timeline_set_chunk_text: () => null,
      cloud_upload_note_sessions: () => null,
    },
  };
}

function TranscriptPlayerHarness({
  disabled,
  longNames = false,
  takes = 1,
}: {
  disabled: boolean;
  longNames?: boolean;
  /** More than one: two recordings, with audio, so the player offers a choice. */
  takes?: number;
}) {
  const turn = (
    chunkIdx: number,
    label: string,
    text: string,
    startMs: number,
  ): TimelineEntry => ({
    startMs: startMs,
    endMs: startMs + 3000,
    label,
    text,
    words: text.split(" ").map((w, i) => ({
      text: w,
      start_ms: startMs + i * 300,
      end_ms: startMs + i * 300 + 300,
    })),
    sessionId: "s1",
    sessionIndex: 0,
    chunkIdx,
  });
  const [timeline, setTimeline] = useState<TimelineEntry[]>([
    turn(0, longNames ? "Michael Mehlum Wilhelmsen" : "Michael", "Skal vi ta gjennomgangen nå?", 0),
    turn(1, longNames ? "Hege Marie Tronshaugen-Lillevik" : "Hege", "Ja, jeg har notatene klare", 3000),
    turn(2, longNames ? "Hege Marie Tronshaugen-Lillevik" : "Hege", "og tallene fra forrige kvartal", 6000),
    turn(3, longNames ? "Michael Mehlum Wilhelmsen" : "Michael", "Bra — da starter vi der.", 9000),
  ]);
  return (
    <TranscriptPlayer
      noteId="mock-note"
      timeline={timeline}
      setTimeline={setTimeline}
      sessions={Array.from({ length: takes }, (_, i) => ({
        id: `s${i + 1}`,
        index: i + 1,
        startedAt: new Date().toISOString(),
        durationMs: 12000,
        streams: ["mic" as const],
        canTranscribe: false,
        canRetranscribe: false,
        hasPlayback: takes > 1,
      }))}
      fallbackPlaybackUrl={null}
      audioAvailable={takes > 1}
      keepAudio={false}
      disabled={disabled}
      fill
      bottomAligned={false}
    />
  );
}

// ---- #146 axis: the Transcript panel with nothing in it -------------------
// A "Transcribe manually" capture leaves this pane reporting the gap, so the
// control that closes it belongs here and not only in the toolbar. What needs
// eyes: a bordered button under two lines of muted text, centred in a column
// that is otherwise all disabled grey — and whether it still reads as an offer
// at `PANEL_FLOOR`, where the sentence takes a line more.
function panelEmptyCase(pending: boolean, width = 320): Scenario {
  return {
    wrap: (node) => (
      <div className="flex-1 min-h-0 flex justify-center px-6 py-8">
        <div
          className="w-full rounded-[var(--radius-card)] bg-[var(--color-surface)] flex flex-col min-h-0 px-4 py-4"
          style={{ maxWidth: width }}
        >
          {node}
        </div>
      </div>
    ),
    render: () => (
      <PanelEmpty
        icon={<MessageSquare size={22} strokeWidth={1.5} />}
        text={
          pending
            ? "This recording hasn't been transcribed yet."
            : "No transcript yet."
        }
        action={
          pending ? (
            <button type="button" className="nd-btn">
              <Files size={15} strokeWidth={1.6} />
              Transcribe
            </button>
          ) : undefined
        }
      />
    ),
    // Nothing here talks to the backend — the button is inert on purpose, so
    // the scenario is only ever a question about the layout.
    ipc: {},
  };
}

// ---- #146 axis: the Transcribe action ON the panel that reports it missing --
// The whole note, because the question is about a control's place among the
// others: the empty state's button under two lines of muted text, and — once a
// second take is pending on a note that already has text — the icon sitting
// between Copy and Re-transcribe, in a row that also holds two pickers.
function noteTranscribeCase(withText: boolean, replay?: ReplayRun): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Kvartalsgjennomgang",
    transcript: withText ? "Michael: Skal vi ta gjennomgangen nå?\nHege: Ja, jeg har notatene klare" : "",
    language: "no",
    expected_speakers: 2,
  });
  const take = (index: number, pending: boolean) => ({
    id: `s${index}`,
    index,
    startedAt: new Date(1_755_000_000_000).toISOString(),
    durationMs: 1_800_000,
    streams: ["mic"],
    hasPlayback: true,
    canTranscribe: pending,
    canRetranscribe: true,
  });
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [],
      note_sessions: () =>
        withText ? [take(1, false), take(2, true)] : [take(1, true)],
    },
    seed: replay ? () => useRecordingStore.setState({ transcribing: { n1: replay } }) : undefined,
  };
}

// #234: the transcript player with its volume control, playing a quiet tone
// from a blob URL so the boost's Web Audio routing runs as it would in the app.
function notePlayerCase(): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Kvartalsgjennomgang",
    transcript: "Michael: Skal vi ta gjennomgangen nå?\nHege: Ja, jeg har notatene klare",
    language: "no",
  });
  const entry = (i: number, label: string, text: string) => ({
    startMs: i * 4000,
    endMs: i * 4000 + 3500,
    label,
    text,
    words: [],
    sessionId: "s1",
    sessionIndex: 1,
    chunkIdx: i,
  });
  const take = {
    id: "s1",
    index: 1,
    startedAt: new Date(1_755_000_000_000).toISOString(),
    durationMs: 8000,
    streams: ["mic"],
    hasPlayback: true,
    canTranscribe: false,
    canRetranscribe: true,
  };
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [
        entry(0, "Michael", "Skal vi ta gjennomgangen nå?"),
        entry(1, "Hege", "Ja, jeg har notatene klare"),
      ],
      note_timeline_repair: () => ({ repaired: false, coversTranscript: true }),
      note_sessions: () => [take],
      note_session_playback_path: () => "/mock/playback.wav",
    },
    seed: () => {
      const url = URL.createObjectURL(quietToneWav(8));
      (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } })
        .__TAURI_INTERNALS__.convertFileSrc = () => url;
    },
  };
}

// ---- #217 axis: the Transcript tab's Clean view -----------------------------
// The whole note, because the question is the switch's place among the tab's
// other rows, and what the clean paragraphs read like. "pending": a pass a
// third of the way through, the words it hasn't reached drawn as placeholders.
function noteCleanCase(view: "clean" | "verbatim", pending = false): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Kvartalsgjennomgang",
    transcript:
      "Michael: Eh, skal vi, skal vi ta gjennomgangen nå?\nHege: Ja, ehm, jeg har jeg har notatene klare.",
    language: "no",
  });
  // Words spread evenly over an entry's slot, as the backend would time them.
  const timed = (text: string, startMs: number) =>
    text.split(" ").map((t, k) => ({ text: t, start_ms: startMs + k * 300, end_ms: startMs + k * 300 + 250 }));
  const said: [string, string][] = [
    ["Michael", "Eh, skal vi, skal vi ta gjennomgangen nå?"],
    ["Hege", "Ja, ehm, jeg har jeg har notatene klare."],
    ["Hege", "Og tallene fra fra forrige kvartal, altså, de ligger i mappa."],
    ["Michael", "Bra. Øh, da starter vi der. Jeg tenkte at vi, liksom, ser på på churn først."],
    ["Hege", "Mm."],
    ["Hege", "Churn er, eh, den er faktisk nede. Fra fire komma to til tre komma ni prosent."],
    ["Stian", "Ja, ja. Det, eh, det fikser jeg."],
  ];
  const timeline = said.map(([label, text], i) => ({
    startMs: i * 4000,
    endMs: i * 4000 + 3800,
    label,
    text,
    words: timed(text, i * 4000),
    sessionId: "s1",
    sessionIndex: 1,
    chunkIdx: i,
  }));
  const turn = (i: number, text: string, edited = false): CleanItem => ({
    kind: "turn",
    id: `t${i}`,
    speaker: said[i][0],
    text,
    startMs: i * 4000,
    edited,
  });
  const gap = (i: number): CleanItem => ({
    kind: "gap",
    speaker: said[i][0],
    text: said[i][1],
    startMs: i * 4000,
    words: said[i][1].split(" ").length,
  });
  const items: CleanItem[] = [
    turn(0, "Skal vi ta gjennomgangen nå?"),
    turn(1, "Ja, jeg har notatene klare, og tallene fra forrige kvartal ligger i mappa.", true),
    ...(pending
      ? [gap(3), gap(5), gap(6)]
      : [
          turn(3, "Bra. Da starter vi der. Jeg tenkte at vi ser på churn først."),
          turn(5, "Churn er faktisk nede, fra 4,2 til 3,9 prosent."),
          gap(6),
        ]),
  ];
  const words = said.reduce((n, [, t]) => n + t.split(" ").length, 0);
  const take = {
    id: "s1",
    index: 1,
    startedAt: new Date(1_755_000_000_000).toISOString(),
    durationMs: 20000,
    streams: ["mic"],
    hasPlayback: true,
    canTranscribe: false,
    canRetranscribe: true,
  };
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      settings_get: (args) => {
        const key = (args as { key?: string } | undefined)?.key;
        return key === "transcript_view" ? view : null;
      },
      note_timeline: () => timeline,
      note_timeline_repair: () => ({ repaired: false, coversTranscript: true }),
      note_sessions: () => [take],
      note_session_playback_path: () => "/mock/playback.wav",
      note_clean: () => ({ segments: 0, keptVerbatim: 0 }),
      note_clean_available: () => true,
      note_clean_view: (): CleanView => ({
        takes: [{ sessionId: "s1", items, stale: false }],
        words,
        cleanedWords: pending ? 23 : words - 8,
        edited: 1,
        unreadable: false,
      }),
      note_clean_edit: () => null,
    },
    seed: () => {
      const url = URL.createObjectURL(quietToneWav(8));
      (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } })
        .__TAURI_INTERNALS__.convertFileSrc = () => url;
      if (pending) useRecordingStore.setState({ cleaning: { n1: { done: 1, total: 3 } } });
    },
  };
}

function quietToneWav(seconds: number): Blob {
  const rate = 16_000;
  const n = rate * seconds;
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => buf.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  buf.setUint32(4, 36 + n * 2, true);
  text(8, "WAVEfmt ");
  buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true);
  buf.setUint16(22, 1, true);
  buf.setUint32(24, rate, true);
  buf.setUint32(28, rate * 2, true);
  buf.setUint16(32, 2, true);
  buf.setUint16(34, 16, true);
  text(36, "data");
  buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    buf.setInt16(44 + i * 2, Math.round(300 * Math.sin((2 * Math.PI * 220 * i) / rate)), true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

// #232: the Share popover on a note in a workspace. `owner` decides whether the
// reader is its author (controls) or a member it was shared with (read-only).
function noteShareCase(owner: string, isPrivate: boolean, sharedWith: string[]): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Styremøte 10. november 2026",
    body: "<p>Møtedeltagere: Stian, Michael, Petter</p>",
    workspace_id: "ws1",
    owner,
    private: isPrivate,
    shared_with: sharedWith,
  });
  const ws = { id: "ws1", name: "Screenpartner", role: "owner", plan_status: "active" };
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [],
      note_sessions: () => [],
      notes_set_access: () => null,
      cloud_status: () => ({
        ...DISCONNECTED,
        configured: true,
        logged_in: true,
        base_url: "https://sync.humla.team",
        user: { id: "u1", email: "michael@example.no", name: "Michael Wilhelmsen", verified: true },
        current_workspace: ws,
        workspaces: [ws],
      }),
      cloud_workspace_members: () => [
        { id: "u1", email: "michael@example.no", name: "Michael Wilhelmsen", role: "owner" },
        { id: "u-stian", email: "stian@example.no", name: "Stian Berg", role: "member" },
        { id: "u-petter", email: "petter@example.no", name: "Petter Hansen", role: "member" },
        { id: "u-anne", email: "anne@example.no", name: "Anne Kristiansen", role: "member" },
        { id: "u-ola", email: "ola@example.no", name: "Ola Nordmann", role: "viewer" },
        { id: "u-kari", email: "kari@example.no", name: "Kari Lie", role: "member" },
      ],
    },
  };
}

// #298: a meeting's note, with its details from the calendar, and the invitees
// offered as names for its speakers.
function noteMeetingCase(answer: () => NoteMeeting | Promise<NoteMeeting>): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Oppstart ny nettside",
    body: "<p>Hege viser utkastet til forsiden.</p>",
    transcript:
      "Speaker 1: Skal vi ta gjennomgangen nå?\nSpeaker 2: Ja, jeg har notatene klare.\nSpeaker 3: Fint, da starter vi.",
    language: "no",
    created_at: Date.now(),
  });
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [],
      note_sessions: () => [],
      calendar_has_meeting: () => true,
      calendar_note_meeting: answer,
      speaker_label_stats: () => [
        { label: "Hege", note_count: 12, last_used_at: 1_767_000_000 },
        { label: "Michael", note_count: 31, last_used_at: 1_767_000_000 },
      ],
    },
  };
}

function demoMeeting(change: Partial<CalendarMeeting> = {}): NoteMeeting {
  const startsAt = new Date().setHours(9, 0, 0, 0);
  const invitee = (name: string, more: { organizer?: boolean; declined?: boolean } = {}) => ({
    name,
    address: `${name.split(" ")[0].toLowerCase()}@example.no`,
    organizer: false,
    declined: false,
    ...more,
  });
  return {
    state: "found",
    meeting: {
      title: "Oppstart ny nettside",
      startsAt,
      endsAt: startsAt + 45 * 60_000,
      cancelled: false,
      link: "https://meet.google.com/abc-defg-hij",
      people: [
        invitee("Michael Wilhelmsen"),
        invitee("Hege Tronshaugen", { organizer: true }),
        invitee("Petter Hansen", { declined: true }),
        { name: "", address: "post@kunden.example.no", organizer: false, declined: false },
        invitee("Anne Kristiansen"),
      ],
      agenda:
        "Vi går gjennom:\n\n1. Mål for den nye siden\n2. Innhold og struktur\n3. Fremdrift fram til lansering\n\nTa gjerne med eksempler på sider dere liker.",
      ...change,
    },
  };
}

function demoLargeMeeting(): NoteMeeting {
  const names = [
    "Kari Nordmann-Hansen", "Ola Nordmann", "Stian Berg", "Anne Kristiansen", "Kari Lie", "Petter Hansen",
    "Maximilian Alexander Vestergaard-Kristoffersen", "Ingrid Solberg", "Jonas Dahl", "Sofie Lund", "Åse Bakke",
    "Øyvind Moen", "Hanne Vik",
  ];
  const startsAt = new Date(new Date().getFullYear() + 1, 0, 4, 13).getTime();
  return demoMeeting({
    title: "Halvårsgjennomgang med alle avdelingene og kunden om hva som står igjen før lanseringen",
    startsAt,
    endsAt: startsAt + 90 * 60_000,
    cancelled: true,
    link: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_ExampleExampleExample%40thread.v2/0?context=%7b%22Tid%22%3a%22abc%22%7d",
    people: names.map((name, i) => ({
      name,
      address: `person${i}@example.no`,
      organizer: i === 6,
      declined: i === 1 || i === 9,
    })),
    agenda: Array.from({ length: 14 }, (_, i) => `${i + 1}. Status fra avdeling ${i + 1}, med tall og plan videre`).join("\n"),
  });
}

// #272: tables in a note's body, a narrow one and one wider than the column.
function noteTableCase(): Scenario {
  const row = (cells: string[], tag = "td") =>
    `<tr>${cells.map((c) => `<${tag}><p>${c}</p></${tag}>`).join("")}</tr>`;
  const note = makeNote({
    id: "n1",
    title: "Prosjektmøte",
    body:
      "<p>Handlingspunkter fra møtet:</p>" +
      `<table><tbody>${row(["#", "Action", "Owner", "Deadline"], "th")}` +
      row(["1", "Send updated quote", "Alice", "Friday"]) +
      row(["2", "Book site visit", "Bob", ""]) +
      "</tbody></table>" +
      "<p>Kostnader per leverandør:</p>" +
      `<table><tbody>${row(["Leverandør", "Q1", "Q2", "Q3", "Q4", "Kommentar til budsjettet"], "th")}` +
      row(["Nordlys Bygg AS", "120 000", "95 000", "140 000", "110 000", "Må reforhandles før neste kvartal, se e-post fra Hege"]) +
      "</tbody></table>" +
      "<p>Neste møte mandag.</p>",
  });
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [],
      note_sessions: () => [],
    },
  };
}

// A note in a workspace under its organisation's 90-day retention: the meta row
// says when it goes, and the date picker offers only earlier dates within it.
// `-move` has the note in a second workspace and the backend refusing the move.
function noteRetentionCase(move = false): Scenario {
  const base = noteShareCase("u1", false, []);
  const reason = "Case notes are kept for 90 days.";
  const note = makeNote({
    id: "n1",
    title: "Styremøte 10. november 2026",
    body: "<p>Møtedeltagere: Stian, Michael, Petter</p>",
    workspace_id: move ? "ws2" : "ws1",
    owner: "u1",
    created_at: (move ? Date.now() - 120 * 86_400_000 : Date.now() - 10 * 86_400_000),
  });
  const workspaces = [
    { id: "ws1", name: "Barnevern", role: "owner", plan_status: "active" },
    { id: "ws2", name: "Screenpartner", role: "owner", plan_status: "active" },
  ];
  const cloud = base.ipc.cloud_status as () => Record<string, unknown>;
  return {
    ...base,
    ipc: {
      ...base.ipc,
      notes_list: () => [note],
      notes_get: () => note,
      cloud_status: () => ({ ...cloud(), current_workspace: workspaces[move ? 1 : 0], workspaces }),
      notes_set_workspace: () => {
        throw "Notes older than 90 days can't be moved to Barnevern.";
      },
      org_status: () => ({
        policy: {
          org_name: "Northwind",
          reason,
          local_only: false,
          retention_days: 90,
          telemetry_off: false,
          audio_forbidden: false,
          rules: [{ kind: "retention_days", source: "Northwind", reason }],
        },
        orgs: [],
        retention: { ws1: 90 },
      }),
    },
  };
}

// ---- #146 axis: the note toolbar at the widths the body column really gets --
// The toolbar sits in the BODY column, whose width is the window minus the
// context panel (clamped 320–720) — so at the 720px minimum window it can be
// under 400px wide, and the row carries a back link plus up to three `.nd-btn`s
// and two icon buttons. `.nd-btn` is `flex-shrink: 0; white-space: nowrap`, so
// the row cannot absorb the squeeze; it degrades by container query instead.
// One scenario per width, because the whole question is where each step lands.
//
// `width` is the column, not the viewport: the `@container` is the toolbar's own
// inline size, which is what the real one queries too.
function toolbarCase(
  width: number,
  pending: boolean,
  sidebarCollapsed = false,
): Scenario {
  return {
    wrap: (node) => (
      <div className="flex-1 min-h-0 flex flex-col items-center gap-3 py-6">
        <p className="text-xs text-[var(--color-text-muted)]">
          body column: {width}px
          {sidebarCollapsed && " · sidebar collapsed (traffic-light gutter)"}
        </p>
        {/* The rounded card the body column is, so an overflowing row is
            visible as a row that leaves its card. */}
        <div
          className="rounded-[var(--radius-card)] bg-[var(--color-surface)] overflow-hidden"
          style={{ width }}
        >
          <MemoryRouter>{node}</MemoryRouter>
        </div>
      </div>
    ),
    render: () => (
      <NoteToolbar
        noteId="mock-note"
        backTo="/"
        backLabel="Kundemøter og oppfølging"
        readOnly={false}
        recActive={false}
        recordBlock={null}
        panelOpen
        onTogglePanel={() => {}}
        onSummarizeFailed={() => {}}
        onRegenerateTitle={() => {}}
        flushEdits={async () => {}}
        pendingTranscription={pending}
        isTranscribing={false}
        sidebarCollapsed={sidebarCollapsed}
      />
    ),
    ipc: {
      notes_list: () => [],
    },
  };
}

// Every settings-section scenario stands its section in the same scrollable
// column the dialog gives it. A shared wrap because a section judged in a
// wider or narrower box than the real one is judged against the wrong layout.
const settingsWrap: Scenario["wrap"] = (node) => (
  <div className="flex-1 min-h-0 overflow-y-auto">
    <div className="max-w-2xl mx-auto px-8 py-7">{node}</div>
  </div>
);

// ---- #172 axis: the MCP integration section in Settings --------------------
// What needs eyes here is the multi-line Codex snippet: CommandSnippet's block
// mode wraps instead of truncating, and a config stanza next to a Copy button
// is the one row in this section that isn't a plain control row.
//
// `settingsWrap` mirrors SettingsLayout's content column — the Section card
// fills its container, so a full-width wrapper would stretch the snippets far
// past what they ever get in the real dialog.
//
// #213 adds the webhook rows to the same section. `webhook` turns them on with
// a saved endpoint, so the stored header reads as a name over an empty value.
function integrationsCase(enabled: boolean, webhook = false): Scenario {
  return {
    wrap: settingsWrap,
    render: () => <IntegrationsHarness mcp={enabled} webhook={webhook} />,
    ipc: {
      mcp_server_path: () => "/Applications/Humla.app/Contents/MacOS/humla-mcp",
      webhook_get_endpoint: () => ({
        url: "https://hooks.example.com/humla/ingest",
        headers: ["Authorization"],
      }),
      webhook_set_endpoint: () => undefined,
    },
  };
}

function IntegrationsHarness({ mcp, webhook }: { mcp: boolean; webhook: boolean }) {
  const [s, setS] = useState({
    ...DEFAULTS,
    mcp_enabled: String(mcp),
    webhook_enabled: String(webhook),
  } as Record<EditableKey, string>);
  return <IntegrationsSection s={s} update={(k, v) => setS((p) => ({ ...p, [k]: v }))} />;
}

// ---- #227: the Copilot card's three resting states, and the sign-in code
// once "Sign in with GitHub" is pressed in the signed-out one.
function copilotCase(state: "no-cli" | "broken-cli" | "signed-out" | "signed-in"): Scenario {
  return {
    wrap: settingsWrap,
    render: () => <CopilotHarness />,
    ipc: {
      copilot_status: () => ({
        login: state === "signed-in" || state === "broken-cli" ? "octocat" : null,
        cliPath: state === "no-cli" ? null : "/Users/u/.hermes/node/lib/node_modules/@github/copilot/node_modules/@github/copilot-darwin-arm64/copilot",
        cliVersion: state === "no-cli" ? null : state === "broken-cli" ? "0.9.0" : "1.0.114",
        cliError:
          state === "broken-cli"
            ? "Couldn't start the Copilot CLI: version mismatch: server=3, supported=4–4"
            : null,
        cliIsDownload: false,
        downloadVersion: "1.0.114",
      }),
      copilot_sign_in_start: () => ({
        userCode: "8C17-B75D",
        verificationUri: "https://github.com/login/device",
        expiresIn: 899,
      }),
      copilot_sign_in_cancel: () => undefined,
      copilot_cli_download: () => undefined,
      copilot_models: () => [
        { id: "auto", name: "Auto", vendor: null },
        { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5", vendor: "Anthropic" },
        { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", vendor: "OpenAI" },
      ],
    },
  };
}

function CopilotHarness() {
  const copilot = useCopilotStatus({ enabled: true });
  const [model, setModel] = useState("auto");
  return (
    <CopilotCard
      copilot={copilot}
      model={model}
      onModelChange={setModel}
      modelDescription="Used for summaries and titles."
    />
  );
}

// ---- #173: the custom endpoint on each surface. What needs eyes is the URL
// field and key row sharing a card with the Test's two report lines, the model
// field at rest and while editing, and a long base URL in the error.
const CUSTOM_LISTING = [
  "deepseek/deepseek-chat",
  "deepseek/deepseek-r1",
  "elevenlabs/scribe-v2",
  "openai/gpt-5.5",
  "openai/gpt-4o-transcribe",
];

function customCase(surface: "summary" | "chat" | "transcription"): Scenario {
  return {
    wrap: settingsWrap,
    render: () =>
      surface === "transcription" ? <TranscriptionHarness downloading={false} /> : <CustomHarness surface={surface} />,
    ipc: {
      provider_key_get: (args) => ((args as { provider: string }).provider === "custom" ? "stored" : null),
      provider_key_set: () => undefined,
      custom_list_models: () => CUSTOM_LISTING,
      summary_prompts_list: () => [],
      custom_endpoint_test: () => ({
        listing: {
          outcome: "failed",
          message:
            "HTTP 404 from https://gateway.internal.example.com/openai/v1/models. Nothing answers at that address, or it doesn't know the model — check the base URL and model in Settings.",
        },
        completion: { outcome: "ok", message: "deepseek/deepseek-chat answered." },
      }),
      get_transcribe_config: () => ({
        default: { provider: "custom", model: "elevenlabs/scribe-v2" },
        per_language: {},
      }),
      settings_get: (args) =>
        (args as { key: string }).key === "custom_base_url" ? "https://openrouter.ai/api/v1" : null,
      local_models: () => [],
      diarize_status: () => ({ downloaded: false, needsWarmUp: false, warmUpError: null, sizeBytes: 0, path: "" }),
    },
  };
}

function CustomHarness({ surface }: { surface: "summary" | "chat" }) {
  const [s, setS] = useState({
    ...DEFAULTS,
    summary_provider: "custom",
    chat_provider: "custom",
    custom_base_url: "https://openrouter.ai/api/v1",
    custom_model: "deepseek/deepseek-chat",
  } as Record<EditableKey, string>);
  const update = async (k: EditableKey, v: string) => setS((p) => ({ ...p, [k]: v }));
  return surface === "summary" ? <SummaryTab s={s} update={update} /> : <ChatTab s={s} update={update} />;
}

// ---- #213: the confirmation before a note is sent. What needs eyes is the
// receiver's host sitting in the sentence, and the unset state's error with
// its way out to Settings.
function webhookSendCase(destination: string | null): Scenario {
  const note = makeNote({ id: "n1", title: "Weekly planning" });
  return {
    wrap: (node) => <MemoryRouter>{node}</MemoryRouter>,
    render: () => (
      <SendToWebhookModal note={note} open onClose={() => {}} flushEdits={async () => {}} />
    ),
    ipc: {
      webhook_destination: () => {
        if (destination === null) throw "Add a webhook URL in Settings → General → Integrations first.";
        return destination;
      },
      webhook_send_note: () => undefined,
    },
  };
}

// ---- The export dialog, whose format picker carries three choices.
function exportCase(): Scenario {
  const note = makeNote({ id: "n1", title: "Weekly planning", summary: "- Ship", transcript: "You: hi" });
  return {
    wrap: (node) => <MemoryRouter>{node}</MemoryRouter>,
    render: () => (
      <ExportModal note={note} open onClose={() => {}} onCreateTeam={() => {}} flushEdits={async () => {}} />
    ),
    ipc: { export_note: () => undefined },
  };
}

// ---- #224: ⋯ → Save audio…'s sheet, in each of the three things it can say
// before it asks where — all takes there, some gone, none at all — plus the
// whole note view for the menu item's place beside Export….
function saveAudioCase(
  takes: { index: number; durationMs: number | null }[],
  keepAudio = true,
): Scenario {
  const note = makeNote({ id: "n1", title: "Weekly planning" });
  return {
    wrap: (node) => <MemoryRouter>{node}</MemoryRouter>,
    render: () => <SaveAudioModal note={note} open onClose={() => {}} keepAudio={keepAudio} />,
    ipc: { note_audio_export_info: () => takes, export_note_audio: () => undefined },
  };
}

function saveAudioNoteCase(): Scenario {
  const note = makeNote({
    id: "n1",
    title: "Weekly planning",
    transcript: "Michael: Shall we go through the launch?\nHege: Yes, I have the notes ready",
  });
  return {
    route: "/note/n1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [note],
      notes_get: () => note,
      note_timeline: () => [],
      note_audio_export_info: () => [
        { index: 1, durationMs: 3_254_000 },
        { index: 2, durationMs: 240_000 },
      ],
    },
  };
}

// ---- #179: the local chat provider, on Ollama and on a server that is not
// Ollama. The second is the case the issue was filed about: no `ollama pull`
// commands, and an embedder pointed at its own address. jsdom asserts the words
// but not that two input rows and a status line sit right in the column.
function chatCase(kind: "ollama" | "compat" | "compat-embedding"): Scenario {
  let unembedded = 4;
  const chatUrl = kind === "ollama" ? "http://localhost:11434/v1" : "http://127.0.0.1:8000/v1";
  const model = kind === "ollama" ? "gemma4:12b-mlx" : "mlx-community/Qwen3-8B";
  return {
    wrap: settingsWrap,
    render: () => (
      <ChatHarness
        chatUrl={chatUrl}
        model={model}
        embedUrl={kind === "compat-embedding" ? "http://localhost:11434/v1" : ""}
      />
    ),
    ipc: {
      local_llm_list_models: () => [model, "embeddinggemma"],
      // A library part-way through: the embedder answers and four notes still
      // have no vector under its name — the two facts #179 kept conflating.
      // Stateful, so pressing Embed now leads somewhere.
      chat_unembedded_note_count: () => unembedded,
      chat_embed_missing: () => {
        const n = unembedded;
        unembedded = 0;
        return n;
      },
      chat_stale_note_count: () => 0,
      // Only the Ollama-side embedder answers; on the bare compat server the
      // probe fails, which is the state that has to read as a soft warning
      // rather than an error.
      local_llm_embed_probe: (args) => {
        const url = (args as { baseUrl: string }).baseUrl;
        if (url.includes(":11434")) return 768;
        throw new Error("HTTP 404 from http://127.0.0.1:8000/v1/embeddings: Not Found");
      },
      provider_key_get: () => null,
    },
  };
}

function ChatHarness({
  chatUrl,
  model,
  embedUrl,
}: {
  chatUrl: string;
  model: string;
  embedUrl: string;
}) {
  const [s, setS] = useState({
    ...DEFAULTS,
    chat_provider: "ollama",
    chat_model: model,
    local_llm_base_url: chatUrl,
    embed_base_url: embedUrl,
  } as Record<EditableKey, string>);
  return <ChatTab s={s} update={async (k, v) => setS((prev) => ({ ...prev, [k]: v }))} />;
}

// ---- #21 axis: menu-bar mode in the Recording section ----------------------
// Same wrapper as the Integrations case, and for the same reason: the section
// has to be judged inside SettingsLayout's content column, not stretched.
// Both toggle states, because the close-to-tray copy swaps entirely — it names
// which regime is in force rather than describing the switch.
function menubarCase(closeToTray: boolean, hotkey: string, detectionSupported = true): Scenario {
  return {
    wrap: settingsWrap,
    render: () => <MenubarHarness closeToTray={closeToTray} />,
    ipc: {
      record_hotkey_get: () => hotkey,
      record_hotkey_set: () => null,
      launch_at_login_get: () => closeToTray,
      launch_at_login_set: () => null,
      meeting_detection_supported: () => detectionSupported,
      permissions_status: () => ({ microphone: "granted", screen: "granted", systemAudio: "granted", notifications: "granted" }),
      stored_audio_stats: () => ({ notes: 0, files: 0, bytes: 0, noteIds: [] }),
    },
  };
}

function MenubarHarness({ closeToTray }: { closeToTray: boolean }) {
  const [s, setS] = useState({
    ...DEFAULTS,
    close_to_tray: closeToTray ? "true" : "false",
  } as Record<EditableKey, string>);
  return <RecordingSection s={s} update={async (k, v) => setS((prev) => ({ ...prev, [k]: v }))} />;
}

// ---- #146: audio retention and the "Transcribe manually" disclosure --------
// Both toggles are LIVE here, because the thing to judge is the reveal: the
// second row appears only once retention is on, and the section has to hold its
// shape as it does. jsdom asserts the presence; only a real webview shows
// whether the row lands where a row should.
function retentionCase(keepAudio: boolean, manual: boolean): Scenario {
  return {
    wrap: settingsWrap,
    render: () => <RetentionHarness keepAudio={keepAudio} manual={manual} />,
    ipc: {
      record_hotkey_get: () => "Command+Control+KeyR",
      record_hotkey_set: () => null,
      permissions_status: () => ({ microphone: "granted", screen: "granted", systemAudio: "granted", notifications: "granted" }),
      stored_audio_stats: () => ({ notes: 0, files: 0, bytes: 0, noteIds: [] }),
    },
  };
}

function RetentionHarness({
  keepAudio,
  manual,
}: {
  keepAudio: boolean;
  manual: boolean;
}) {
  const [keep, setKeep] = useState(keepAudio ? "true" : "false");
  const [man, setMan] = useState(manual ? "true" : "false");
  const s = {
    ...DEFAULTS,
    keep_audio: keep,
    transcribe_manually: man,
  } as Record<EditableKey, string>;
  return (
    <RecordingSection
      s={s}
      update={async (k, v) => {
        if (k === "keep_audio") setKeep(v);
        if (k === "transcribe_manually") setMan(v);
      }}
    />
  );
}

// ---- Settings → Transcription: who transcribes each language, the models on
// this Mac and the expert knobs. `downloading` puts a model's download in
// progress for the rows waiting on it; `managed` brings an organisation's
// local_only rule for every workspace.
const PARAKEET_LANGUAGES = ["bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk"];

function mockLocalModels(downloaded: string[]) {
  const model = (
    id: string,
    label: string,
    size: number,
    languages: string[],
    engine: "whisper" | "parakeet",
    detectsLanguage = languages.length !== 2,
  ) => ({
    id,
    label,
    sizeBytesHint: size,
    kind: languages.length ? "language_specific" : "multilingual",
    languages,
    languageCount: languages.length || 99,
    detectsLanguage,
    engine,
    downloaded: downloaded.includes(id),
    sizeBytes: downloaded.includes(id) ? size : null,
    path: downloaded.includes(id) ? "/x" : null,
  });
  return [
    model("large-v3-turbo-q5", "Large v3 Turbo", 574_000_000, [], "whisper"),
    model("large-v3-q5", "Large v3", 1_080_000_000, [], "whisper"),
    model("medium-q5", "Medium", 539_000_000, [], "whisper"),
    model("nb-whisper-large-q5", "NB Whisper Large", 1_159_237_632, ["no", "nn"], "whisper"),
    model("pianissimo-no", "Pianissimo", 649_000_000, ["no", "nn"], "parakeet"),
    model("parakeet-v3", "Parakeet TDT v3", 485_000_000, PARAKEET_LANGUAGES, "parakeet", true),
  ];
}

function transcriptionCase({ managed = false, downloading = false } = {}): Scenario {
  const reason = "Barnevern data stays on this Mac.";
  const policy = {
    org_name: managed ? "Northwind" : null,
    reason: managed ? reason : null,
    local_only: managed,
    retention_days: 0,
    telemetry_off: false,
    audio_forbidden: false,
    rules: managed ? [{ kind: "local_only", source: "Northwind", reason }] : [],
  };
  return {
    wrap: settingsWrap,
    render: () => <TranscriptionHarness downloading={downloading} />,
    ipc: {
      get_transcribe_config: () => ({
        default: managed
          ? { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true }
          : { provider: "deepgram", model: "nova-3" },
        per_language: {
          no: { provider: "local", model_id: "pianissimo-no", preset: "quality", use_gpu: true },
          en: { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true },
          ...(managed ? {} : { sv: { provider: "custom", model: "" } }),
        },
      }),
      provider_key_get: (args) => ((args as { provider: string }).provider === "openai" ? "stored" : null),
      provider_key_test: () => ({ ok: true, status: 200, error: null }),
      local_models: () => mockLocalModels(["large-v3-turbo-q5", "pianissimo-no"]),
      settings_get: (args) => ({ language: "no", summary_provider: "anthropic" } as Record<string, string>)[(args as { key: string }).key] ?? null,
      diarize_status: (args) => {
        const on = (args as { engine: DiarizeEngine }).engine === "nemotron3";
        return { downloaded: on, needsWarmUp: false, warmUpError: null, sizeBytes: on ? ENGINE_SIZE.nemotron3 : null, path: on ? "/x" : null };
      },
      org_status: () => ({
        policy,
        device: policy,
        managed: { ...policy, org_name: null, reason: null, local_only: false, rules: [] },
        orgs: managed ? [{ id: "o1", name: "Northwind", reason, vocabulary: [], workspaces: ["ws1"] }] : [],
        org_policies: [],
        governed: {},
        retention: {},
      }),
    },
  };
}

function TranscriptionHarness({ downloading }: { downloading: boolean }) {
  const h = useSettings();
  if (!downloading) return <TranscriptionTab {...h} />;
  return (
    <TranscriptionTab
      {...h}
      local={{ ...h.local, downloading: { "parakeet-v3": { received: 194_000_000, total: 485_000_000 } } }}
      pending={{ sv: { modelId: "parakeet-v3", failed: false }, da: { modelId: "large-v3-q5", failed: true } }}
      transcribeConfig={{
        ...h.transcribeConfig,
        per_language: {
          ...h.transcribeConfig.per_language,
          sv: { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true },
          da: { provider: "local", model_id: "large-v3-turbo-q5", preset: "quality", use_gpu: true },
        },
      }}
    />
  );
}

const ENGINE_SIZE: Record<DiarizeEngine, number> = { nemotron3: 193_000_000, community1: 21_776_918 };

// Home shows one card at a time, so a scenario about one of them has to have
// answered those before it.
const seen =
  (...notices: string[]) =>
  (args: unknown) =>
    notices.includes((args as { key: string }).key) ? "seen" : null;

function nemotronOfferCase(offer?: NemotronOfferState): Scenario {
  return {
    route: "/",
    render: () => null,
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      settings_get: (args) => {
        const key = (args as { key: string }).key;
        if (key === "nemotron_offer") return "pending";
        if (key === "diarize_model") return "community1";
        return seen("calendar_notice", "meeting_notice")(args);
      },
      diarize_download: () => new Promise(() => {}),
    },
    seed: offer ? () => useNemotronOffer.setState({ offer }) : undefined,
  };
}

// ---- system audio through its own permission -------------------------------
// Onboarding, Settings and Home's card, each in the state that decides its copy:
// never asked, turned down, and macOS before 14.2 (Screen Recording).
function systemAudioPermissions(systemAudio: string, screen: string) {
  return { microphone: "granted", screen, systemAudio, notifications: "granted" };
}

function systemAudioCase(where: "onboarding" | "settings" | "home", systemAudio: string, screen = "denied"): Scenario {
  const permissions_status = () => systemAudioPermissions(systemAudio, screen);
  if (where === "home") {
    return {
      route: "/",
      render: () => null,
      ipc: {
        notes_list: () => demoNotes(),
        folders_list: () => DEMO_FOLDERS,
        permissions_status,
        settings_get: seen("calendar_notice", "meeting_notice"),
      },
    };
  }
  if (where === "settings") {
    return {
      wrap: settingsWrap,
      render: () => (
        <Section title="Permissions">
          <Permissions />
        </Section>
      ),
      ipc: { permissions_status },
    };
  }
  return { step: "permissions", render: (ctx) => <PermissionsStep ctx={ctx} />, ipc: { permissions_status } };
}

// ---- meeting detection explained (#88) --------------------------------------
// The wizard's step and Home's card, in each notification permission state,
// since meeting prompts are notifications.
function meetingsCase(
  where: "onboarding" | "home",
  notifications: PermissionStatus,
  calendar: PermissionStatus = "not_determined",
): Scenario {
  const ipc = {
    notifications_status: () => notifications,
    calendar_access: () => calendar,
    permissions_request: () => ({ notifications: "granted" }),
  };
  if (where === "home") {
    return {
      route: "/",
      render: () => null,
      ipc: {
        ...ipc,
        notes_list: () => demoNotes(),
        folders_list: () => DEMO_FOLDERS,
        meeting_detection_supported: () => true,
        settings_get: seen("calendar_notice"),
      },
    };
  }
  return { step: "meetings", render: (ctx) => <MeetingsStep ctx={ctx} />, ipc };
}

// ---- the calendar (#298) ----------------------------------------------------
// Home's Up next in each state, and Settings → Calendar under each kind of
// access.
function upNextCase(answer: () => UpNext): Scenario {
  return {
    route: "/",
    render: () => null,
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      calendar_up_next: answer,
      settings_get: seen("calendar_notice", "meeting_notice"),
    },
  };
}

function demoMeetings(): UpNext {
  const minute = 60_000;
  const hour = 60 * minute;
  const at = (days: number, hours: number) => new Date().setHours(hours, 0, 0, 0) + days * 24 * hour;
  const meeting = (title: string, startsAt: number, length: number) => ({
    keys: [title],
    title,
    startsAt,
    endsAt: startsAt + length,
  });
  return {
    state: "meetings",
    meetings: [
      meeting("Weekly sync", Date.now() - 10 * minute, 30 * minute),
      meeting("Oppstartsmøte med Hege om lanseringsplanen og alt som gjenstår før jul", at(1, 9), hour),
      meeting("", at(1, 13), 45 * minute),
      meeting("Design review", at(3, 14), hour),
    ],
  };
}

function calendarSettingsCase(
  access: PermissionStatus,
  accounts: CalendarAccount[] = [],
  notifications: PermissionStatus = "granted",
): Scenario {
  return {
    route: "/settings?tab=calendar",
    render: () => null,
    ipc: {
      permissions_status: () => systemAudioPermissions("granted", "granted"),
      notifications_status: () => notifications,
      calendar_settings: () => ({ access, accounts, silenced: accounts.length ? DEMO_SILENCED : [] }),
    },
  };
}

const DEMO_SILENCED = [
  { id: "s1", title: "Weekly sync" },
  { id: "s2", title: "Statusmøte med alle avdelingslederne i Oslo, Bergen og Trondheim" },
  { id: "s3", title: "" },
];

// Home's card for an install that never met the calendar in the wizard, at
// each of its questions.
function calendarNoticeCase(
  access: PermissionStatus,
  notifications: PermissionStatus = "granted",
  keepsRunning = false,
): Scenario {
  return {
    route: "/",
    render: () => null,
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      meeting_detection_supported: () => true,
      calendar_access: () => access,
      calendar_up_next: () => (access === "granted" ? demoMeetings() : { state: "off" }),
      notifications_status: () => notifications,
      settings_get: (args) =>
        (args as { key: string }).key === "close_to_tray" ? String(keepsRunning) : null,
    },
  };
}

const DEMO_CALENDARS: CalendarAccount[] = [
  {
    id: "exchange",
    title: "Exchange",
    quiet: true,
    calendars: [
      { id: "e1", title: "Calendar", on: true, limit: null },
      { id: "e2", title: "Helligdager i Norge", on: false, limit: "no_guests" },
    ],
  },
  {
    id: "google",
    title: "kari@example.com",
    quiet: false,
    calendars: [
      { id: "g2", title: "Kari Nordmann", on: true, limit: null },
      { id: "g3", title: "Møterom og felles kalender for hele avdelingen i Oslo og Bergen", on: true, limit: "no_guests" },
      { id: "g1", title: "Hege Nordmann", on: false, limit: "managed" },
    ],
  },
  {
    id: "icloud",
    title: "iCloud",
    quiet: false,
    calendars: [
      { id: "i1", title: "Familie", on: false, limit: null },
      { id: "i2", title: "Hjemme", on: true, limit: null },
    ],
  },
];

// ---- workspace-creation axis: the sheet's five stages ----------------------
// Five separate scenarios rather than one clickable flow: the stages are DERIVED
// from cloud status, so seeding the status is how you reach one — and each is a
// distinct layout to judge (a pitch panel, a form, a named field, a wait state,
// a growing list). No `wrap`: the sheet portals to <body> and covers the
// viewport, which is exactly what it does in the app.
function workspaceCase(stage: "connect" | "auth" | "name" | "trial" | "invite"): Scenario {
  const ws = (plan: CloudWorkspace["plan_status"]): CloudWorkspace => ({
    id: "w1",
    name: "Acme Inc",
    role: "owner",
    plan_status: plan,
  });
  const signedIn: CloudStatus = {
    ...DISCONNECTED,
    configured: true,
    logged_in: true,
    base_url: "https://sync.humla.team",
    user: { id: "u1", email: "michael@example.no", name: "Michael", verified: true },
    billing_enabled: true,
    seat_price_cents: 500,
    seat_currency: "usd",
  };
  const status: CloudStatus =
    stage === "connect"
      ? { ...DISCONNECTED, configured: false }
      : stage === "auth"
        ? { ...signedIn, logged_in: false, user: null }
        : stage === "name"
          ? signedIn
          : {
              ...signedIn,
              current_workspace: ws(stage === "trial" ? "none" : "trialing"),
              workspaces: [ws(stage === "trial" ? "none" : "trialing")],
            };
  return {
    wrap: (node) => <div className="flex-1 min-h-0">{node}</div>,
    render: () => <WorkspaceHarness status={status} pinned={stage === "trial" || stage === "invite"} />,
    ipc: {
      cloud_status: () => status,
      cloud_sign_in_methods: signInMethodsByDomain(false),
      cloud_create_workspace: () => ws("none"),
      cloud_invite_member: () => "invited",
      cloud_billing_checkout: () => "https://checkout.stripe.test/x",
    },
  };
}

function WorkspaceHarness({ status, pinned }: { status: CloudStatus; pinned: boolean }) {
  // Seed before the first paint so the sheet never renders a stage it is about
  // to leave — the store is the component's only input.
  const [ready] = useState(() => {
    useCloudStore.setState({ status, ready: true });
    return true;
  });
  // `pinned` scenarios work an EXISTING workspace, which is how the read-only
  // banner enters; the others create one, so they pass no id.
  return ready ? (
    <NewWorkspaceModal
      open
      onClose={() => console.log("[mock] close")}
      workspaceId={pinned ? "w1" : null}
    />
  ) : null;
}

// ---- theme axis: every token-driven surface on one page --------------------
// Real components where one exists (Toggle, Segmented, CommandSnippet's mono
// block); the utility classes themselves where the component is a page (a nav
// row, a bar, a badge). The point is to see a whole design at once — type scale,
// control language, icon size, row rhythm — not to exercise behaviour.
function ThemeSpecimen() {
  const [on, setOn] = useState(true);
  const [seg, setSeg] = useState("balanced");
  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-7">
      <div>
        <div className="nd-title">Weekly sync with Hege</div>
        <p className="prose-note mt-2">
          Body copy in the theme’s own size, leading and tracking. Long enough to
          show the measure and how the line spacing reads over more than one line
          of actual prose.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="nd-label">Controls</div>
        <div className="flex flex-wrap items-center gap-3">
          <button className="nd-btn-primary nd-btn">
            <Check size={14} strokeWidth={2} />
            Summarise
          </button>
          <button className="nd-btn">
            <Copy size={14} strokeWidth={2} />
            Secondary
          </button>
          <button className="nd-btn-icon" aria-label="Icon button">
            <Copy strokeWidth={1.6} />
          </button>
          <button className="nd-btn-icon is-active" aria-label="Active icon button">
            <Check strokeWidth={1.6} />
          </button>
          <span className="nd-badge">Synced</span>
          <Toggle checked={on} onChange={setOn} label="A switch" />
        </div>
        <Segmented
          label="Quality"
          value={seg}
          onChange={setSeg}
          options={[
            { value: "fast", label: "Fast" },
            { value: "balanced", label: "Balanced" },
            { value: "quality", label: "Quality" },
          ]}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="nd-label">Navigation + bars</div>
        <div className="nd-bar max-w-sm">
          <Search strokeWidth={1.5} className="text-[var(--color-icon)] shrink-0" />
          <input placeholder="Search notes" className="flex-1 text-sm min-w-0 bg-transparent" />
        </div>
        <div className="nd-list max-w-sm mt-1">
          <div className="nd-navrow is-active">
            <Files strokeWidth={1.6} className="shrink-0 opacity-85" />
            <span className="flex-1 truncate">All notes</span>
            <span className="text-[11px] text-[var(--color-text-disabled)]">12</span>
          </div>
          <div className="nd-navrow">
            <MessageCircle strokeWidth={1.6} className="shrink-0 opacity-85" />
            <span className="flex-1 truncate">Chat</span>
          </div>
          <div className="nd-navrow">
            <FolderIcon strokeWidth={1.6} className="shrink-0 opacity-85" />
            <span className="flex-1 truncate">Kundemøter</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="nd-label">Commands</div>
        <CommandSnippet command="ollama pull gemma4:12b-mlx" />
      </div>

      <div className="flex flex-col gap-2">
        <div className="nd-label">Tokens</div>
        <div className="flex flex-wrap gap-2">
          {[
            "--color-canvas",
            "--color-sidebar-bg",
            "--color-surface",
            "--color-surface-2",
            "--color-surface-raised",
            "--color-accent",
            "--color-accent-soft",
            "--color-record",
            "--color-danger",
            "--color-interactive",
            "--color-success",
            "--color-warning",
            "--color-speaker-4",
          ].map((t) => (
            <div key={t} className="flex items-center gap-2 text-[11px] text-[var(--color-text-muted)]">
              <span
                className="w-5 h-5 rounded border border-[var(--color-line-visible)]"
                style={{ background: `var(${t})` }}
              />
              {t.replace("--color-", "")}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---- #90 axis: is a title being written for this note right now? -----------
//
// A layout question, which is why it's here: the shimmer stands IN for the
// title box, so its line box has to be exactly the height the real title
// occupies — otherwise the meta row under it jumps when the call lands. Both
// cases render inside the note body's own column so the width is honest.
function titleCase(writing: boolean, title: string): Scenario {
  return {
    wrap: (node) => (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full px-12 pt-3 pb-32 max-w-[640px]">{node}</div>
      </div>
    ),
    render: () => (
      <>
        <NoteTitleBox title={title} onChange={() => {}} readOnly={false} writing={writing} />
        {/* The meta row is the thing that must not move. */}
        <div className="mb-8 pb-4 border-b border-[var(--color-line)]">
          <div className="flex flex-wrap items-center gap-1 -mx-2">
            <span className="nd-meta">19 Aug 2026</span>
            <span className="nd-meta is-interactive">Kundemøter</span>
          </div>
        </div>
        <p className="text-[var(--color-text-muted)]">
          Body copy, so the column below the title has something in it.
        </p>
      </>
    ),
    ipc: {},
  };
}

// ---- #174 axis: whether the no-audio warning can name its input device ------
//
// The copy grew by a device name, so the question worth looking at is whether
// it still fits — which jsdom, pinning every box to 0, cannot answer.
//
// The width to judge it at is `BODY_MIN` (420), NOT the window's 720px
// `minWidth`: RecordingBar positions itself against the note page's body
// column, and the sidebar and right panel both eat into that. 420 is the
// narrowest that column is allowed to get.
const BODY_MIN_PX = 420;

function noAudioCase(device: string | null, width = BODY_MIN_PX): Scenario {
  return {
    wrap: (node) => (
      <div
        className="relative mx-auto h-[200px] border border-dashed border-[var(--color-line-visible)]"
        style={{ width }}
      >
        {node}
      </div>
    ),
    render: () => {
      // The bar reads the store, not IPC. Seed the exact state the warning
      // needs: this note recording, mic never heard, and past the ~10s latch.
      useRecordingStore.setState({
        status: { noteId: "n1", phase: "recording" },
        micHeard: false,
        activeSince: null,
        activeAccumMs: 20_000,
        diag: {
          noteId: "n1",
          micFrames: 224_000,
          sysFrames: 224_000,
          chunks: 0,
          micPeak: 0,
          sysPeak: 0,
          inputDevice: device,
        },
      });
      return <RecordingBar noteId="n1" />;
    },
    ipc: {},
  };
}

// ---- #177 axis: how wide the controls row is against the column it centres in
//
// The row is diagnostics pill + (optionally) a busy pill + the timer/controls
// pill, every one of them `shrink-0 whitespace-nowrap` — so the row's width is
// a constant and the column's is not. jsdom pins every box to 0, so whether
// the row fits can only be asked here (and by `scripts/measure-recording-bar.js`,
// which sweeps these widths).
//
// The widths that matter: 420 is `BODY_MIN`, the narrowest the body column is
// nominally allowed to be, and 414 is what it actually gets in the SHIPPED
// DEFAULT — 1100px window, sidebar open, panel at its clamped 406. The bar
// overhung both before the degradation ladder went in.
function recBarCase(
  width: number,
  opts: {
    summarizing?: boolean;
    paused?: boolean;
    long?: boolean;
    // #182: the row after stop, where the controls are gone and the progress
    // pill stands where they were. `pending`/`done` are the drain's own count.
    phase?: "recording" | "paused" | "stopping" | "diarizing" | "idle";
    pending?: number;
    done?: number;
    // Which step of the post-stop chain the `diarizing` phase is in, and its
    // discrete position where the step has units to count.
    step?: Step;
    index?: number;
    count?: number;
    /** The recording's meeting was due to end by now. */
    dueToEnd?: string;
    // A capture that ran with "Transcribe manually" on: its stop draws no bar
    // at all, so this scenario is a row that must be EMPTY.
    deferred?: boolean;
    // A replay of that capture's retained audio, which is what the row carries
    // instead. `total: 0` is a run that hasn't reported its length yet, and
    // `phase: "diarizing"` is the second half of a take — indeterminate, and
    // the widest label the pill carries.
    replay?: {
      done: number;
      total: number;
      take?: number;
      takes?: number;
      step?: Step;
      index?: number;
      count?: number;
    };
  } = {},
): Scenario {
  const {
    summarizing = false,
    paused = false,
    long = false,
    pending,
    done,
    deferred,
    replay,
    step,
    index,
    count,
    dueToEnd,
  } = opts;
  const phase = opts.phase ?? (paused ? "paused" : "recording");
  return {
    wrap: (node) => (
      <div className="flex-1 flex flex-col items-center gap-3 py-6">
        <p className="text-xs text-[var(--color-text-muted)]">
          body column: {width}px
          {summarizing && " · summarizing"}
          {paused && " · paused"}
          {long && " · long recording"}
          {phase === "stopping" && ` · stopping ${done ?? 0}/${pending ?? 0}`}
          {phase === "diarizing" && ` · ${step ?? "identifying speakers"}`}
          {count ? ` ${index ?? 1}/${count}` : ""}
          {deferred && " · deferred stop (no bar)"}
          {replay &&
            ` · ${replay.step ?? "transcribing"} ${replay.done}/${replay.total}ms` +
              (replay.takes ? ` take ${replay.take ?? 1} of ${replay.takes}` : "") +
              (replay.count ? ` stream ${replay.index ?? 1}/${replay.count}` : "")}
        </p>
        {/* The body column, dashed so an overhanging row is visible as one that
            leaves it. Deliberately NOT `overflow-hidden`: the real column has
            no clip either, which is why the overhang paints over the nav card
            on one side and under the context panel on the other. */}
        <div
          className="relative h-[220px] border border-dashed border-[var(--color-line-visible)]"
          style={{ width }}
        >
          {node}
        </div>
      </div>
    ),
    render: () => {
      // The bar reads the store, not IPC. `long` seeds the widest content each
      // pill can honestly reach: a 90-minute capture (4-digit seconds, 3-digit
      // chunk count) and a timer past the hour.
      useRecordingStore.setState({
        status: { noteId: "n1", phase, pending, done, deferred, step, index, count },
        dueToEnd: dueToEnd === undefined ? null : { noteId: "n1", title: dueToEnd },
        summarizing: summarizing ? { n1: true } : {},
        transcribing: replay
          ? {
              n1: {
                startedAt: Date.now(),
                step: replay.step ?? "transcribing",
                doneMs: replay.done,
                totalMs: replay.total,
                take: replay.take,
                takes: replay.takes,
                index: replay.index,
                count: replay.count,
              },
            }
          : {},
        micHeard: true,
        activeSince: null,
        activeAccumMs: 0,
        micLevel: 0.4,
        sysLevel: 0.2,
        diag: {
          noteId: "n1",
          micFrames: long ? 16000 * 5400 : 16000 * 14,
          sysFrames: long ? 16000 * 5400 : 16000 * 14,
          chunks: long ? 428 : 3,
          micPeak: 0.4,
          sysPeak: 0.2,
          inputDevice: "MacBook Pro-mikrofon",
        },
      });
      return <RecordingBar noteId="n1" />;
    },
    ipc: {},
  };
}

// The whole app on the note grid with a capture in some state (#182): the
// compact indicator is the only thing on this screen that says so.
function capturingLibraryCase(
  status: RecordingStatus,
  transcribing: Record<string, ReplayRun> = {},
): Scenario {
  return {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
    seed: () => useRecordingStore.setState({ status, transcribing }),
  };
}

const MOCK_WORKSPACE = {
  id: "w1",
  name: "Humla",
  role: "owner" as const,
  plan_status: "active" as const,
};

// ---- #115 axis: is anything pinned -----------------------------------------
function chatPinsCase(pinned: boolean): Scenario {
  return {
    wrap: (node) => (
      // The right context panel at its 320px floor — the width the whole
      // composer-row question is about.
      <div className="flex justify-center p-8">
        <div className="flex h-[520px] w-[320px] flex-col rounded-[var(--radius-card)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
          {node}
        </div>
      </div>
    ),
    render: () => <ChatPanel target={{ kind: "note", noteId: "n1" }} />,
    seed: () => {
      useNotesStore.setState({
        clients: [{ id: "c-acme", name: "Sparebanken Vest", created_at: 0, updated_at: 0 }],
      });
    },
    ipc: {
      provider_key_get: () => "sk-test",
      chat_history: () => ({ conversationId: "c1", messages: [] }),
      chat_get_breadth: () => "all",
      chat_get_pin: (a) =>
        pinned
          ? (a as { kind: string }).kind === "client"
            ? "c-acme"
            : "Hege Tronshaugen"
          : "",
      chat_list_conversations: () => [],
      notes_list: () => demoNotes(),
      clients_list: () => DEMO_CLIENTS,
      speaker_label_stats: () => [
        { label: "Hege Tronshaugen", notes: 4, lastUsed: 0 },
        { label: "Michael", notes: 9, lastUsed: 0 },
      ],
      cloud_speaker_roster: () => [],
    },
  };
}

// ---- notifications while Humla is the app in front --------------------------
const NOTIFICATION = {
  offer: {
    id: "calendar-event:1",
    title: "Ta notater fra Ukesmøte?",
    body: "",
    actions: [
      { id: "take-notes", title: "Ta notater" },
      { id: "not-this-series", title: "Ikke for denne serien" },
    ],
  },
  long: {
    id: "calendar-event:2",
    title: "Ta notater fra Oppstartsmøte med Hege om lanseringsplanen og alt som gjenstår før jul?",
    body: "Budsjettgjennomgang, hele året lagres først.",
    actions: [
      { id: "take-notes", title: "Ta notater" },
      { id: "not-this-series", title: "Ikke for denne serien" },
    ],
  },
  detected: {
    id: "meeting-1",
    title: "Møte oppdaget",
    body: "Zoom",
    actions: [{ id: "take-notes", title: "Ta notater" }],
  },
  plain: { id: "saved", title: "Opptaket er lagret", body: "Lagret i «Ukesmøte»", actions: [] },
} satisfies Record<string, WindowNotification>;

function windowNotificationCase(route: string, ...up: WindowNotification[]): Scenario {
  return {
    route,
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      notes_get: () => demoNotes()[0],
      folders_list: () => DEMO_FOLDERS,
      settings_get: seen("calendar_notice", "meeting_notice"),
      window_notifications: () => up,
    },
  };
}

const CASES: Record<string, Scenario> = {
  "window-notification": windowNotificationCase("/", NOTIFICATION.offer),
  "window-notification-note": windowNotificationCase(`/note/${demoNotes()[0].id}`, NOTIFICATION.offer),
  "window-notification-stack": windowNotificationCase(
    "/all-notes",
    NOTIFICATION.long,
    NOTIFICATION.detected,
    NOTIFICATION.plain,
  ),
  "window-notification-settings": windowNotificationCase("/settings?tab=calendar", NOTIFICATION.offer),
  "window-notification-onboarding": windowNotificationCase("/onboarding", NOTIFICATION.offer),
  home: {
    route: "/",
    render: () => null,
    ipc: { notes_list: () => demoNotes(), folders_list: () => DEMO_FOLDERS },
  },
  // --- #90: the automatic titler's two states. Compare `title-writing` against
  // `title-idle` and `title-idle-long` — nothing below the title may shift.
  "title-idle": titleCase(false, "Recording 19 Aug 14:32"),
  "title-writing": titleCase(true, "Recording 19 Aug 14:32"),
  "title-idle-long": titleCase(
    false,
    "Oppstartsmøte med Hege om lanseringsplanen og alt som gjenstår",
  ),

  // --- #21: menu-bar mode. Off (the default), on, and with no shortcut set.
  menubar: menubarCase(false, "Command+Control+KeyR"),
  "menubar-on": menubarCase(true, "Command+Control+KeyR"),
  "menubar-nohotkey": menubarCase(false, ""),
  "meetings-macos13": menubarCase(false, "Command+Control+KeyR", false),

  // --- #146: the toolbar at the widths the body column really gets. The
  // `-wide` pair is the comfortable case; each step down is a documented
  // degradation, and `toolbar-380` is the 720px-window / 320px-panel floor.
  "toolbar-wide": toolbarCase(760, true),
  "toolbar-620": toolbarCase(620, true),
  "toolbar-520": toolbarCase(520, true),
  "toolbar-430": toolbarCase(430, true),
  "toolbar-380": toolbarCase(380, true),
  // Without a pending take there is no Transcribe button — the case that
  // shipped before #146, for comparison.
  "toolbar-380-notranscribe": toolbarCase(380, false),
  // Collapsed sidebar: the same row minus 104px, spent on clearing the traffic
  // lights. Its thresholds are shifted up by exactly that.
  "toolbar-collapsed-760": toolbarCase(760, true, true),
  "toolbar-collapsed-620": toolbarCase(620, true, true),
  "toolbar-collapsed-430": toolbarCase(430, true, true),

  // --- #146: the deferred-transcription disclosure. `retention-off` must show
  // one row; the other two are the revealed toggle in both positions.
  "retention-off": retentionCase(false, false),
  "retention-on": retentionCase(true, false),
  "retention-manual": retentionCase(true, true),

  // --- Settings → Transcription.
  transcription: transcriptionCase(),
  "transcription-managed-downloading": transcriptionCase({ managed: true, downloading: true }),
  "system-audio-onboarding": systemAudioCase("onboarding", "not_determined"),
  "system-audio-onboarding-denied": systemAudioCase("onboarding", "denied"),
  "system-audio-onboarding-old-macos": systemAudioCase("onboarding", "unsupported"),
  "system-audio-settings": systemAudioCase("settings", "not_determined"),
  "system-audio-settings-denied": systemAudioCase("settings", "denied"),
  "system-audio-offer": systemAudioCase("home", "not_determined", "granted"),
  "meetings-onboarding": meetingsCase("onboarding", "not_determined"),
  "meetings-onboarding-denied": meetingsCase("onboarding", "denied"),
  "meetings-onboarding-granted": meetingsCase("onboarding", "granted"),
  "meetings-onboarding-connected": meetingsCase("onboarding", "granted", "granted"),
  "meetings-onboarding-connected-denied": meetingsCase("onboarding", "denied", "granted"),
  "meetings-onboarding-calendar-denied": meetingsCase("onboarding", "granted", "denied"),
  "calendar-notice": calendarNoticeCase("not_determined"),
  "calendar-notice-notifications": calendarNoticeCase("granted", "not_determined"),
  "calendar-notice-notifications-denied": calendarNoticeCase("granted", "denied"),
  "calendar-notice-menu-bar": calendarNoticeCase("granted"),
  "meeting-notice": meetingsCase("home", "not_determined"),
  "meeting-notice-denied": meetingsCase("home", "denied"),
  "meeting-notice-granted": meetingsCase("home", "granted"),
  "up-next": upNextCase(demoMeetings),
  "up-next-empty": upNextCase(() => ({ state: "meetings", meetings: [] })),
  "up-next-later": upNextCase(() => {
    const demo = demoMeetings();
    return demo.state === "meetings" ? { ...demo, meetings: demo.meetings.slice(1) } : demo;
  }),
  "up-next-blocked": upNextCase(() => ({ state: "blocked", access: "denied" })),
  "up-next-reconnect": upNextCase(() => ({ state: "blocked", access: "not_determined" })),
  "calendar-settings": calendarSettingsCase("granted", DEMO_CALENDARS),
  "calendar-settings-notifications": calendarSettingsCase("granted", DEMO_CALENDARS, "not_determined"),
  "calendar-settings-notifications-denied": calendarSettingsCase("granted", DEMO_CALENDARS, "denied"),
  "calendar-settings-empty": calendarSettingsCase("granted"),
  "calendar-settings-unasked": calendarSettingsCase("not_determined"),
  "calendar-settings-denied": calendarSettingsCase("denied"),
  "calendar-settings-write-only": calendarSettingsCase("write_only"),
  "calendar-settings-old-macos": calendarSettingsCase("unsupported"),
  "offer-home": nemotronOfferCase(),
  "offer-downloading": nemotronOfferCase({ stage: "downloading", fraction: 0.42, phase: "downloading" }),
  "offer-warming": nemotronOfferCase({ stage: "downloading", fraction: 0, phase: "warming" }),
  "offer-failed": nemotronOfferCase({ stage: "offered", error: "The download didn’t finish: The Internet connection appears to be offline." }),
  "offer-prepare-failed": nemotronOfferCase({
    stage: "offered",
    error:
      "Preparing the model for this Mac failed: Output backing for feature named 'speaker_preds' is not compatible with the model's output feature description.",
  }),
  "offer-done": nemotronOfferCase({ stage: "done" }),

  // --- #179: local chat on Ollama, on a plain OpenAI-compat server, and on one
  // whose embedder is pointed back at Ollama (the shape the issue needs).
  "chat-ollama": chatCase("ollama"),
  "chat-compat": chatCase("compat"),
  "chat-compat-embedding": chatCase("compat-embedding"),

  // --- #172: the MCP switch, off (the default) and on (snippets revealed).
  "mcp-off": integrationsCase(false),
  "mcp-on": integrationsCase(true),

  // --- #213: the webhook rows with a saved endpoint, and the send's confirmation.
  "webhook-settings": integrationsCase(false, true),
  "copilot-no-cli": copilotCase("no-cli"),
  "copilot-broken-cli": copilotCase("broken-cli"),
  "copilot-signed-out": copilotCase("signed-out"),
  "copilot-signed-in": copilotCase("signed-in"),
  "custom-summary": customCase("summary"),
  "custom-chat": customCase("chat"),
  "custom-transcription": customCase("transcription"),
  "webhook-send": webhookSendCase("hooks.example.com"),
  "webhook-send-unset": webhookSendCase(null),
  export: exportCase(),

  // --- #224: Save audio's sheet, and the ⋯ menu it opens from.
  "save-audio": saveAudioCase([
    { index: 1, durationMs: 3_254_000 },
    { index: 2, durationMs: 240_000 },
  ]),
  "save-audio-partial": saveAudioCase([
    { index: 1, durationMs: 3_254_000 },
    { index: 2, durationMs: null },
    { index: 3, durationMs: 240_000 },
  ]),
  "save-audio-one": saveAudioCase([{ index: 1, durationMs: 1_265_000 }]),
  "save-audio-none": saveAudioCase([{ index: 1, durationMs: null }, { index: 2, durationMs: null }], false),
  "save-audio-note": saveAudioNoteCase(),

  // --- #147: the issue's exact report — recommended model already pulled.
  recommended: summaryCase(["gemma4:12b-mlx", "embeddinggemma"]),
  // 16 GB tier fallback.
  "16gb": summaryCase(["qwen3.5:4b"]),
  // Neither recommendation — the merged branch: ✓ + upgrade hint + pull + picker.
  fallback: summaryCase(["llama3.2:3b", "mistral:7b"]),
  // Models present but none can chat.
  "embedding-only": summaryCase(["embeddinggemma"]),
  // No models at all.
  empty: summaryCase([]),
  unreachable: summaryCase("unreachable"),

  // --- #149: the regression — a stored OpenAI default WITH a key must resume
  // onto the Cloud card, showing the stored-key sentinel and a live Test.
  "resume-openai": resumeCase({ provider: "openai", model: "whisper-1" }, {
    openai: "sk-stored",
  }),
  // The same config with no key IS the fresh install: nothing selected.
  "resume-openai-nokey": resumeCase({ provider: "openai", model: "whisper-1" }),
  // The path that already worked, for comparison.
  "resume-deepgram": resumeCase({ provider: "deepgram", model: "nova-3" }, {
    deepgram: "dg-stored",
  }),
  // On-device resume — the other pre-select branch, unchanged by #149.
  "resume-local": resumeCase({
    provider: "local",
    model_id: "large-v3-turbo-q5",
    preset: "quality",
    use_gpu: true,
  }),
  // No config at all.
  "resume-none": resumeCase(null),

  // --- #168: the free-text transcript editor (notes with no timeline).
  transcript: transcriptCase(false),
  // Recording in flight — no mode to enter, so the header slot is empty.
  "transcript-recording": transcriptCase(true),

  // --- #170: per-turn editing on a timeline-backed note.
  player: playerCase(false),
  // Recording in flight — no edit or delete affordance on any turn.
  "player-recording": playerCase(true),
  // --- #176: the turn title at the two ends of the panel's clamp, and with
  // names long enough to make the title row's truncation do its job. The
  // question at 260 is whether the title row and the open edit box still fit;
  // at 720 it is whether the title still reads as a title.
  "player-260": playerCase(false, 260),
  "player-takes": playerCase(false, 420, false, 2),
  "player-takes-260": playerCase(false, 260, false, 2),
  "player-720": playerCase(false, 720),
  "player-260-longnames": playerCase(false, 260, true),

  // --- #146: the Transcript panel's empty states, with and without the run
  // that would fill it. The narrow one is the real test — the button has to
  // still read as an offer once the sentence wraps.
  "panel-pending": panelEmptyCase(true),
  "panel-pending-260": panelEmptyCase(true, 260),
  "panel-nothing": panelEmptyCase(false),
  // The same two states in the real note, where the action has to hold its own
  // beside the toolbar's copy of it and the panel's pickers.
  // --- #232: who can read a note.
  "note-share-everyone": noteShareCase("u1", false, []),
  "note-share-people": noteShareCase("u1", true, ["u-stian"]),
  "note-share-only-me": noteShareCase("u1", true, []),
  "note-share-readonly": noteShareCase("u-stian", true, ["u1", "u-petter"]),
  "note-retention": noteRetentionCase(),
  "note-retention-move": noteRetentionCase(true),
  "note-player": notePlayerCase(),
  "note-meeting": noteMeetingCase(demoMeeting),
  "note-meeting-large": noteMeetingCase(demoLargeMeeting),
  "note-meeting-bare": noteMeetingCase(() => demoMeeting({ title: "", link: null, people: [], agenda: "" })),
  "note-meeting-missing": noteMeetingCase(() => ({ state: "missing" })),
  "note-meeting-blocked": noteMeetingCase(() => ({ state: "blocked", access: "denied" })),
  "note-meeting-failed": noteMeetingCase(() => Promise.reject("The calendar isn't answering")),
  "note-meeting-slow": noteMeetingCase(async () => {
    await new Promise((done) => setTimeout(done, 1500));
    return demoMeeting();
  }),
  "note-table": noteTableCase(),
  "note-clean": noteCleanCase("clean"),
  "note-clean-verbatim": noteCleanCase("verbatim"),
  "note-clean-pending": noteCleanCase("clean", true),
  "note-pending": noteTranscribeCase(false),
  "note-pending-text": noteTranscribeCase(true),
  // #146: the same note mid-replay. Two surfaces report the one run — the
  // panel that is waiting for the text, and the note's own floating bar for a
  // user who never opens this tab.
  "note-replay": noteTranscribeCase(false, {
    startedAt: Date.now(),
    step: "transcribing",
    doneMs: 62_000,
    totalMs: 180_000,
    take: 2,
    takes: 3,
  }),
  // The same run in its diarize half. The panel is still shimmer — progress
  // has one position — and the bar is what changed.
  "note-replay-diarize": noteTranscribeCase(false, {
    startedAt: Date.now(),
    step: "diarizing",
    doneMs: 120_000,
    totalMs: 180_000,
    take: 2,
    takes: 3,
  }),

  // --- The create-team-workspace sheet, one scenario per derived stage.
  "ws-connect": workspaceCase("connect"),
  "ws-auth": workspaceCase("auth"),
  "ws-name": workspaceCase("name"),
  "ws-trial": workspaceCase("trial"),
  "ws-invite": workspaceCase("invite"),

  // --- #177: the controls row against the column it centres in. `recbar-420`
  // is `BODY_MIN`; `recbar-default` is the width the shipped default window
  // actually gives the column; the `-summary` pair adds the third pill that
  // a summary running during a recording puts in the same row; `-long` is the
  // widest honest content (90-minute capture, paused, hour-plus timer).
  "recbar-wide": recBarCase(900),
  "recbar-default": recBarCase(414),
  "recbar-420": recBarCase(420),
  "recbar-380": recBarCase(380),
  "recbar-summary": recBarCase(414, { summarizing: true }),
  "recbar-summary-380": recBarCase(380, { summarizing: true }),
  "recbar-due": recBarCase(414, { dueToEnd: "Weekly sync" }),
  "recbar-due-untitled": recBarCase(414, { dueToEnd: "" }),
  "recbar-due-wide": recBarCase(900, { dueToEnd: "Weekly sync" }),
  "recbar-due-long": recBarCase(380, {
    dueToEnd: "Oppstartsmøte med Hege om lanseringsplanen og alt som gjenstår før jul",
  }),
  "recbar-long": recBarCase(420, { paused: true, long: true }),
  "recbar-long-summary": recBarCase(420, { paused: true, long: true, summarizing: true }),

  // --- #182: the row after stop. The controls are gone; the frozen timer and
  // the progress pill that stands where they were have to fit the same column,
  // and a summary can still be running over both.
  "recbar-stopping": recBarCase(414, { phase: "stopping", pending: 4, done: 1 }),
  "recbar-stopping-420": recBarCase(420, { phase: "stopping", long: true, pending: 12, done: 9 }),
  "recbar-stopping-380": recBarCase(380, { phase: "stopping", long: true, pending: 12, done: 9 }),
  // Zero pending: the bar is full immediately rather than starting at nothing.
  "recbar-stopping-empty": recBarCase(414, { phase: "stopping", pending: 0, done: 0 }),
  "recbar-stopping-summary": recBarCase(414, {
    phase: "stopping",
    long: true,
    summarizing: true,
    pending: 12,
    done: 9,
  }),
  "recbar-diarizing": recBarCase(414, { phase: "diarizing" }),
  "recbar-diarizing-380": recBarCase(380, { phase: "diarizing", summarizing: true }),

  // --- #146: the replay of a deferred capture, which is the app's longest
  // operation and used to show nothing but a shimmer. The take counter is the
  // widest label the pill can carry, and `-unknown` is a run whose total
  // hasn't been reported yet — full, never a zero-width track. `-deferred` is
  // the row that must draw NOTHING: that stop lands on idle in a few hundred
  // milliseconds.
  "recbar-replay": recBarCase(414, { phase: "idle", replay: { done: 62_000, total: 180_000 } }),
  "recbar-replay-takes": recBarCase(420, {
    phase: "idle",
    replay: { done: 62_000, total: 180_000, take: 2, takes: 3 },
  }),
  "recbar-replay-380": recBarCase(380, {
    phase: "idle",
    replay: { done: 62_000, total: 180_000, take: 2, takes: 3 },
  }),
  "recbar-replay-unknown": recBarCase(414, { phase: "idle", replay: { done: 0, total: 0 } }),
  // The second half of a take. Full and indeterminate — the diarize sidecar
  // emits no progress — with the take named the way the transcribing label
  // names it, which makes this the widest label in the row.
  "recbar-diarize-replay": recBarCase(414, {
    phase: "idle",
    replay: { done: 180_000, total: 180_000, step: "diarizing" },
  }),
  "recbar-diarize-replay-takes": recBarCase(420, {
    phase: "idle",
    replay: { done: 120_000, total: 180_000, take: 2, takes: 3, step: "diarizing" },
  }),
  "recbar-diarize-replay-380": recBarCase(380, {
    phase: "idle",
    replay: { done: 120_000, total: 180_000, take: 2, takes: 3, step: "diarizing" },
  }),
  "recbar-diarize-replay-summary": recBarCase(380, {
    phase: "idle",
    summarizing: true,
    replay: { done: 120_000, total: 180_000, take: 2, takes: 3, step: "diarizing" },
  }),
  "recbar-replay-summary": recBarCase(380, {
    phase: "idle",
    summarizing: true,
    replay: { done: 62_000, total: 180_000, take: 2, takes: 3 },
  }),
  "recbar-deferred": recBarCase(414, { phase: "stopping", deferred: true }),

  // --- Every step of the stop chain, named. All of them shimmer: a counted
  // step puts its count in the label and leaves the track indeterminate. The
  // `-summary` variants are the tight three-pill arrangement, where any new
  // label binds first — "Identifying speakers 2/2" is the widest of these, and
  // the replay's take clause is wider still.
  "recbar-saving": recBarCase(414, {
    phase: "diarizing",
    step: "saving_audio",
    index: 1,
    count: 2,
  }),
  "recbar-saving-380": recBarCase(380, {
    phase: "diarizing",
    step: "saving_audio",
    index: 1,
    count: 2,
  }),
  "recbar-echo": recBarCase(414, { phase: "diarizing", step: "removing_echo" }),
  "recbar-echo-summary": recBarCase(380, {
    phase: "diarizing",
    step: "removing_echo",
    summarizing: true,
  }),
  "recbar-diarizing-2of2": recBarCase(414, {
    phase: "diarizing",
    step: "diarizing",
    index: 2,
    count: 2,
  }),
  "recbar-diarizing-2of2-summary": recBarCase(380, {
    phase: "diarizing",
    step: "diarizing",
    index: 2,
    count: 2,
    summarizing: true,
  }),
  "recbar-playback": recBarCase(414, { phase: "diarizing", step: "writing_playback" }),
  "recbar-playback-summary": recBarCase(380, {
    phase: "diarizing",
    step: "writing_playback",
    summarizing: true,
  }),
  "recbar-unify": recBarCase(414, {
    phase: "diarizing",
    step: "matching_speakers",
    index: 1,
    count: 2,
  }),
  "recbar-unify-420": recBarCase(420, {
    phase: "diarizing",
    step: "matching_speakers",
    index: 1,
    count: 2,
    long: true,
  }),
  "recbar-unify-summary": recBarCase(380, {
    phase: "diarizing",
    step: "matching_speakers",
    index: 1,
    count: 2,
    summarizing: true,
  }),
  // The same steps on a replay, where the take clause takes the counter's
  // slot: which take of the run beats which stream of the take.
  "recbar-replay-playback": recBarCase(420, {
    phase: "idle",
    replay: { done: 120_000, total: 180_000, take: 2, takes: 3, step: "writing_playback" },
  }),
  "recbar-replay-unify": recBarCase(420, {
    phase: "idle",
    replay: { done: 180_000, total: 180_000, take: 3, takes: 3, step: "matching_speakers" },
  }),
  "recbar-replay-unify-summary": recBarCase(380, {
    phase: "idle",
    summarizing: true,
    replay: { done: 180_000, total: 180_000, take: 3, takes: 3, step: "matching_speakers" },
  }),
  // A single-take replay has no take clause, so its steps show the stream
  // counter instead — the one place a replay draws one.
  "recbar-replay-streams": recBarCase(414, {
    phase: "idle",
    replay: { done: 180_000, total: 180_000, step: "diarizing", index: 1, count: 2 },
  }),

  // --- #174: the no-audio warning naming the device it isn't hearing.
  // A real (localized) device name, the fallback when the HAL won't name one,
  // and the clamp doing its job on a pathological user-authored name.
  noaudio: noAudioCase("MacBook Pro-mikrofon"),
  "noaudio-unknown": noAudioCase(null),
  "noaudio-long": noAudioCase("Michael's Extremely Long Audio Interface Name Mk II"),
  // The same pill with the body column at a comfortable width, so the
  // narrow-column layout can be compared against the roomy one.
  "noaudio-wide": noAudioCase("MacBook Pro-mikrofon", 900),

  // --- The note grid, whole-app at /all-notes against a populated library.
  // Card density, excerpt length and the borderless card's separation from its
  // ground are all things jsdom pins to zero.
  // #115: the composer row with the pins' strip above it, at the panel's floor
  // width — the question the prototype settled, now in the real component.
  // `pins` starts with both set; `pins-none` is the unpinned row, which must
  // look exactly as it did before #115.
  pins: chatPinsCase(true),
  "pins-none": chatPinsCase(false),

  notes: {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
  },

  // Search results in the grid: title hits first, then cards showing the
  // passage the query was found in, with the query's chip in the filter row.
  // A card opens its note with the find bar on the query, at the match.
  "notes-search": {
    route: "/all-notes?q=nordvik",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      notes_get: (args) => demoNotes().find((n) => n.id === (args as { id: string }).id),
      note_timeline: () => [],
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
  },

  // Find in a long note: a 4,000-turn transcript, its summary and typed notes
  // all holding "budsjett", for a one-letter ⌘F and stepping across tabs.
  "notes-search-long": {
    route: "/all-notes?q=budsjett",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => [LONG_NOTE, ...demoNotes()],
      notes_get: (args) =>
        [LONG_NOTE, ...demoNotes()].find((n) => n.id === (args as { id: string }).id),
      note_timeline: () => [],
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
  },

  // The same search inside one folder: "mote" finds "Produktmøte" with the
  // accent left out, and the filter row offers to widen it to every note.
  "notes-search-folder": {
    route: "/folder/f2?q=mote",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
  },

  // A search in a folder with no notes: the query's chip and the offer to
  // widen it stay, in place of the empty-folder line.
  "notes-search-empty-folder": {
    route: "/folder/f9?q=nordvik",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => [...DEMO_FOLDERS, { id: "f9", name: "Arkiv", created_at: 0, updated_at: 0 }],
      clients_list: () => DEMO_CLIENTS,
    },
  },

  // The filter row at its widest: a workspace (so the owner axis appears), a
  // client list, folders, and one note whose audio is still waiting to be
  // transcribed. Every axis renders, which is the only way to see whether four
  // pickers plus Clear still read as one row.
  "notes-filters": {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
      notes_with_recordings: () => ["n1", "n2", "n3", "n4"],
      // Through cloud_status rather than a store seed: the app refreshes the
      // cloud store on boot, which would overwrite anything seeded ahead of it.
      cloud_status: () => ({
        ...DISCONNECTED,
        logged_in: true,
        user: { id: "u-me", email: "michael@humla.no", name: "Michael", verified: true },
        current_workspace: MOCK_WORKSPACE,
        workspaces: [MOCK_WORKSPACE],
      }),
      cloud_workspace_members: () => [
        { id: "u-me", email: "michael@humla.no", name: "Michael", role: "owner" },
        { id: "u-hege", email: "hege@humla.no", name: "Hege Nordvik", role: "member" },
      ],
    },
  },

  // --- #182: the compact indicator on the app-wide grid, the one screen with
  // no note view of its own to carry a bar.
  "notes-stopping": capturingLibraryCase({ noteId: "n1", phase: "stopping", pending: 4, done: 1 }),
  "notes-diarizing": capturingLibraryCase({ noteId: "n1", phase: "diarizing" }),
  "notes-recording": capturingLibraryCase({ noteId: "n1", phase: "recording" }),
  // #146: a replay follows the user off the note, which is the whole point of
  // the compact pill — this is the app's longest operation.
  "notes-replay": capturingLibraryCase(
    { noteId: null, phase: "idle" },
    {
      n1: {
        startedAt: Date.now(),
        step: "transcribing",
        doneMs: 62_000,
        totalMs: 180_000,
        take: 2,
        takes: 3,
      },
    },
  ),
  // The same run's diarize half, off the note. The compact pill has a screen
  // edge to itself, so it keeps the take clause the bar's tightest step hides.
  "notes-replay-diarize": capturingLibraryCase(
    { noteId: null, phase: "idle" },
    {
      n1: {
        startedAt: Date.now(),
        step: "diarizing",
        doneMs: 120_000,
        totalMs: 180_000,
        take: 2,
        takes: 3,
      },
    },
  ),
  // The unify pass, plausibly the longest step either chain runs, on the whole
  // app — where a user who has left the note sees it at all.
  "notes-unify": capturingLibraryCase({
    noteId: "n1",
    phase: "diarizing",
    step: "matching_speakers",
    index: 1,
    count: 2,
  }),
  // And the same step of a replay, on the replay's own channel.
  "notes-replay-unify": capturingLibraryCase(
    { noteId: null, phase: "idle" },
    {
      n1: {
        startedAt: Date.now(),
        step: "matching_speakers",
        doneMs: 180_000,
        totalMs: 180_000,
        take: 3,
        takes: 3,
      },
    },
  ),
  // The same screen during a deferred stop: nothing to draw.
  "notes-deferred": capturingLibraryCase({
    noteId: "n1",
    phase: "stopping",
    deferred: true,
  }),

  // A library with nothing in it — the first screen a fresh install shows.
  "notes-empty": {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: { notes_list: () => [], folders_list: () => [], clients_list: () => [] },
  },

  // #190: four notes of the same library under different kinds of activity at
  // once, which is the only way to judge the state line against its neighbours.
  "notes-activity": {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
    seed: () =>
      useRecordingStore.setState({
        status: { noteId: "n1", phase: "recording" },
        activeSince: Date.now() - 754_000,
        transcribing: { n3: { startedAt: Date.now(), step: "diarizing", take: 2, takes: 3 } },
        summarizing: { n2: true },
      }),
  },

  // The same, paused — the one activity whose dot is frozen.
  "notes-activity-paused": {
    route: "/all-notes",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
    },
    seed: () => useRecordingStore.setState({ status: { noteId: "n4", phase: "paused" } }),
  },

  // The same grid inside a folder, where the folder chip is deliberately absent
  // from every card and the filter row carries no unfiled toggle.
  "notes-folder": {
    route: "/folder/f1",
    render: () => null, // unused — `route` renders the app
    ipc: {
      notes_list: () => demoNotes(),
      folders_list: () => DEMO_FOLDERS,
      clients_list: () => DEMO_CLIENTS,
      notes_with_recordings: () => ["n1", "n2", "n3", "n4"],
    },
  },

  // --- The whole Settings dialog over the app, on the unit tests' defaults plus
  // a few templates and terms. `&section=<id>` opens on a section; `?tab=` is
  // not read from the page URL. `settings-workspace` is the same inside a team
  // workspace, where shared templates get their own group;
  // `settings-workspace-viewer` is that as a viewer, who can't edit them.
  settings: {
    route: `/settings?tab=${new URLSearchParams(location.search).get("section") ?? "templates"}`,
    render: () => null, // unused — `route` renders the app
    ipc: settingsContentIpc(null),
  },
  "settings-workspace": {
    route: `/settings?tab=${new URLSearchParams(location.search).get("section") ?? "templates"}`,
    render: () => null, // unused — `route` renders the app
    ipc: settingsContentIpc("member"),
  },
  "settings-workspace-viewer": {
    route: `/settings?tab=${new URLSearchParams(location.search).get("section") ?? "templates"}`,
    render: () => null, // unused — `route` renders the app
    ipc: settingsContentIpc("viewer"),
  },
  // An owner back in Personal with a trialing workspace and a past-due one:
  // Account → Billing lists both without opening either.
  "settings-billing-personal": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: {
      cloud_status: () => ({
        ...DISCONNECTED,
        logged_in: true,
        billing_enabled: true,
        user: { id: "u-me", email: "michael@humla.no", name: "Michael", verified: true },
        current_workspace: null,
        workspaces: [
          { id: "w-trial", name: "Humla", role: "owner", plan_status: "trialing" },
          { id: "w-due", name: "Screenpartner", role: "owner", plan_status: "past_due" },
          { id: "w-other", name: "Acme", role: "member", plan_status: "active" },
        ],
      }),
    },
  },
  // `settings-org` is a member of two departments of an organisation that
  // supplies templates (one for every department, one for two) and terms.
  // Try `&section=vocabulary` and `&section=summaries`.
  "settings-org": {
    route: `/settings?tab=${new URLSearchParams(location.search).get("section") ?? "templates"}`,
    render: () => null, // unused — `route` renders the app
    ipc: settingsOrgIpc(),
  },
  // `settings-org-admin` is the same user as one of the organisation's admins,
  // who edits its templates and terms, and also an admin of Fjordby, where
  // they are in no department. Saves are logged, not applied.
  "settings-org-admin": {
    route: `/settings?tab=${new URLSearchParams(location.search).get("section") ?? "templates"}`,
    render: () => null, // unused — `route` renders the app
    ipc: settingsOrgIpc({ admin: true }),
  },

  // --- Settings → Account, signed in to a workspace. `account-policies` adds an
  // organisation enforcing every policy; `-signed-out` is the same after
  // sign-out, when the cached policies stay in force.
  account: {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: accountIpc({ signedIn: true, policies: false }),
  },
  "account-policies": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: accountIpc({ signedIn: true, policies: true }),
  },
  // `account-invites`: an invite to an organisation's department, in Settings
  // and the workspace switcher. Accepting answers that 2FA is required.
  "account-invites": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: accountIpc({ signedIn: true, policies: false, invites: true }),
  },
  "account-policies-signed-out": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: accountIpc({ signedIn: false, policies: true }),
  },

  // --- local_only: an organisation keeps processing on this Mac. The stored
  // settings point at cloud providers, as they would on a Mac the policy has
  // just reached; each section shows the enforced value as a managed row.
  "summaries-local-only": {
    route: "/settings?tab=summaries",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc(),
  },
  "chat-local-only": {
    route: "/settings?tab=chat",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc(),
  },
  "transcription-local-only": {
    route: "/settings?tab=transcription",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc(),
  },
  "general-local-only": {
    route: "/settings?tab=general",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc(),
  },
  // The same organisation, viewed from a workspace outside its departments.
  "summaries-ungoverned": {
    route: "/settings?tab=summaries",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc({ inDepartment: false }),
  },
  "transcription-ungoverned": {
    route: "/settings?tab=transcription",
    render: () => null, // unused — `route` renders the app
    ipc: localOnlyIpc({ inDepartment: false }),
  },

  // --- audio_forbidden and telemetry_off from an organisation. `org-audio-notice`
  // is the one-time notice before the sweep of audio already on this Mac.
  "recording-audio-forbidden": {
    route: "/settings?tab=recording",
    render: () => null, // unused — `route` renders the app
    ipc: devicePolicyIpc({ notice: false }),
  },
  "general-telemetry-off": {
    route: "/settings?tab=general",
    render: () => null, // unused — `route` renders the app
    ipc: devicePolicyIpc({ notice: false }),
  },
  // A configuration profile sets Norwegian as the interface language's default.
  "general-managed-language": {
    route: "/settings?tab=general",
    render: () => null, // unused — `route` renders the app
    ipc: { interface_language_get: () => ({ choice: null, locale: "nb", managed: "nb" }) },
  },
  "org-audio-notice": {
    route: "/",
    render: () => null, // unused — `route` renders the app
    ipc: { ...devicePolicyIpc({ notice: true }), notes_list: () => demoNotes(), folders_list: () => DEMO_FOLDERS },
  },

  // --- Two-factor authentication. Settings → Account, signed in to a
  // workspace you administer. `-off` also has a workspace waiting for it, so the
  // switcher's locked row and the section's notice show; click "Turn on…" for
  // the setup dialog. `-on` has a workspace requiring it, which holds "Turn off"
  // back. `-sign-in` answers the password with the code step.
  "two-factor-off": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: twoFactorIpc(false),
  },
  "two-factor-on": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: twoFactorIpc(true),
  },
  "two-factor-sign-in": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: {
      cloud_status: () => ({
        ...DISCONNECTED,
        configured: true,
        base_url: "https://sync.humla.team",
        signed_out_email: "m@example.no",
      }),
      cloud_login: () => ({ step: "two_factor" }),
      cloud_verify_two_factor: () => {
        throw { reason: "invalid_code", message: "That code isn't right." };
      },
    },
  },

  // --- Sign in with Microsoft. Settings → Account, signed out. The button
  // shows once the email is at rana.kommune.no (not for gmail.com); on
  // `-everyone` it shows for any email. `-wait` keeps the browser out until
  // Cancel; `-refused` is a tenant no organisation has; `-two-factor` goes on
  // to the code step.
  "microsoft-sign-in-everyone": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: microsoftIpc(() => new Promise(() => {}), true),
  },
  "microsoft-sign-in-wait": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: microsoftIpc(() => new Promise(() => {})),
  },
  "microsoft-sign-in-refused": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: microsoftIpc(async () => {
      await new Promise((r) => setTimeout(r, 600));
      throw {
        reason: "entra_tenant_not_enabled",
        message: "Your organisation doesn't sign in to Humla with Microsoft.",
      };
    }),
  },
  "microsoft-sign-in-two-factor": {
    route: "/settings?tab=account",
    render: () => null, // unused — `route` renders the app
    ipc: microsoftIpc(async () => {
      await new Promise((r) => setTimeout(r, 600));
      return { step: "two_factor" };
    }),
  },

  // --- Themes: the token-driven chrome on one page, so a theme can be judged
  // as a design rather than as a diff. Combine with ?palette= and ?theme=.
  themes: {
    wrap: (node) => <div className="flex-1 min-h-0 overflow-y-auto px-8 py-6">{node}</div>,
    render: () => <ThemeSpecimen />,
    ipc: {},
  },
};

/** humla-cloud's `sign-in-methods`: Microsoft for rana.kommune.no addresses,
 *  or for everyone. */
function signInMethodsByDomain(everyone: boolean): Handler {
  return async (args) => {
    const email = (args as { email?: string } | undefined)?.email ?? "";
    await new Promise((r) => setTimeout(r, 150));
    return { microsoft: everyone || email.toLowerCase().endsWith("@rana.kommune.no") };
  };
}

function microsoftIpc(
  login: () => Promise<unknown>,
  everyone = false,
): Record<string, (args: unknown) => unknown> {
  let cancel: ((e: unknown) => void) | null = null;
  return {
    cloud_status: () => ({ ...DISCONNECTED, configured: true, base_url: "https://sync.humla.team" }),
    cloud_sign_in_methods: signInMethodsByDomain(everyone),
    cloud_login_microsoft: () =>
      new Promise((resolve, reject) => {
        cancel = reject;
        login().then(resolve, reject);
      }),
    cloud_cancel_microsoft: () => {
      cancel?.({ reason: "cancelled", message: "Sign-in with Microsoft was cancelled." });
      cancel = null;
    },
    cloud_verify_two_factor: () => {
      throw { reason: "invalid_code", message: "That code isn't right." };
    },
  };
}

function settingsContentIpc(
  workspace: CloudWorkspace["role"] | null,
): Record<string, (args: unknown) => unknown> {
  const team: CloudWorkspace = { id: "w1", name: "Acme", role: workspace ?? "member", plan_status: "active" };
  const row = (id: string, name: string, content: string, workspace_id = "") => ({
    id,
    name,
    content,
    created_at: 0,
    updated_at: 0,
    workspace_id,
  });
  const templates = [
    row("t1", "Team standup", "List what each person did, what they will do next, and anything blocking them."),
    ...(workspace
      ? [
          row("t2", "Customer call", "Record the customer's questions, what we promised, and follow-ups.", "w1"),
          row("t3", "Retro", "What went well, what didn't, and what we change next sprint.", "w1"),
        ]
      : []),
  ];
  return {
    summary_prompts_list: () => templates,
    settings_get: (args) =>
      (args as { key: string }).key === "custom_vocabulary"
        ? "Humla, Hege Nilsen, ScreenCaptureKit, Tauri, Nemotron"
        : null,
    ...(workspace
      ? {
          cloud_status: () => ({
            ...DISCONNECTED,
            configured: true,
            logged_in: true,
            base_url: "https://sync.humla.team",
            user: { id: "u1", email: "m@example.no", name: "Michael", verified: true },
            current_workspace: team,
            workspaces: [team],
          }),
        }
      : {}),
  };
}

function settingsOrgIpc({ admin = false }: { admin?: boolean } = {}): Record<string, Handler> {
  const base = settingsContentIpc("member");
  const intake: CloudWorkspace = { id: "w1", name: "Intake", role: "member", plan_status: "active" };
  const homeCare: CloudWorkspace = { id: "w2", name: "Home care", role: "member", plan_status: "active" };
  const org = (id: string, name: string, content: string, departments: string[]) => ({
    id,
    name,
    content,
    created_at: 0,
    updated_at: 0,
    workspace_id: "",
    org_id: "o1",
    org_workspaces: departments,
  });
  const own = (base.summary_prompts_list({}) as unknown[]) ?? [];
  return {
    ...base,
    summary_prompts_list: () => [
      org("org_o1_case", "Case meeting", "Record the decision, who owns each action, and the deadline.", []),
      org("org_o1_intake", "Intake review", "List the needs raised, the services offered, and the next contact.", ["w1", "w2"]),
      ...own,
    ],
    cloud_status: () => ({
      ...DISCONNECTED,
      configured: true,
      logged_in: true,
      base_url: "https://sync.humla.team",
      user: { id: "u1", email: "m@example.no", name: "Michael", verified: true },
      current_workspace: intake,
      workspaces: [intake, homeCare],
    }),
    ...(admin
      ? {
          org_admin_orgs: () => [
            { id: "o1", name: "Northwind", require_2fa: false },
            { id: "o2", name: "Fjordby", require_2fa: false },
          ],
          org_admin_content: (args) =>
            (args as { orgId: string }).orgId === "o1"
              ? {
                  templates: [
                    { client_id: "case", name: "Case meeting", content: "Record the decision, who owns each action, and the deadline.", workspaces: [] },
                    { client_id: "intake", name: "Intake review", content: "List the needs raised, the services offered, and the next contact.", workspaces: ["w1", "w2", "w7"] },
                    { client_id: "night", name: "Night shift handover", content: "Who was seen, what changed, what's next.", workspaces: ["w7"] },
                  ],
                  vocabulary: ["Northwind", "IPLOS", "Individual plan", "Coordinating unit", "Smith, John"],
                }
              : {
                  templates: [
                    { client_id: "board", name: "Board minutes", content: "Motions, votes and who voted how.", workspaces: [] },
                    { client_id: "audit", name: "Audit review", content: "Findings and the owner of each.", workspaces: ["x1", "x2"] },
                  ],
                  vocabulary: ["Fjordby", "Formannskap"],
                },
          org_template_open: (args) => ({
            name: (args as { clientId: string }).clientId === "intake" ? "Intake review" : "Case meeting",
            content: "Record the decision, who owns each action, and the deadline.",
            workspaces: (args as { clientId: string }).clientId === "intake" ? ["w1", "w2"] : [],
            hidden: (args as { clientId: string }).clientId === "intake" ? 1 : 0,
          }),
          org_template_save: (args) => console.log("[mock] org_template_save", args),
          org_template_delete: (args) => console.log("[mock] org_template_delete", args),
          org_vocabulary_edit: (args) => console.log("[mock] org_vocabulary_edit", args),
        }
      : {}),
    org_status: () => ({
      policy: {
        org_name: null,
        reason: null,
        local_only: false,
        retention_days: 0,
        telemetry_off: false,
        audio_forbidden: false,
        rules: [],
      },
      orgs: [
        {
          id: "o1",
          name: "Northwind",
          reason: "Approved for every department.",
          vocabulary: ["Northwind", "IPLOS", "Individual plan", "Coordinating unit"],
          workspaces: ["w1", "w2"],
        },
      ],
    }),
  };
}

function accountIpc({ signedIn, policies, invites = false }: { signedIn: boolean; policies: boolean; invites?: boolean }) {
  const team: CloudWorkspace = { id: "w1", name: "Northwind Health", role: "member", plan_status: "active" };
  const reason = "Nothing leaves this Mac.";
  const kinds = ["local_only", "retention_days", "telemetry_off", "audio_forbidden"] as const;
  return {
    cloud_status: () =>
      signedIn
        ? {
            ...DISCONNECTED,
            configured: true,
            logged_in: true,
            base_url: "https://sync.humla.team",
            user: { id: "u1", email: "m@example.no", name: "Michael", verified: true },
            current_workspace: team,
            workspaces: [team],
            invites: invites
              ? [
                  {
                    id: "i1",
                    workspace_id: "w2",
                    workspace_name: "Child welfare",
                    organisation_name: "Bergen kommune",
                    role: "member",
                    invited_by_name: "Kari Nordmann",
                    created: "2026-11-18 10:00:00.000Z",
                    policy: { local_only: true, retention_days: 90, telemetry_off: false, audio_forbidden: true },
                    policy_reason: "Case notes stay on municipal devices.",
                  },
                ]
              : [],
          }
        : {
            ...DISCONNECTED,
            configured: true,
            base_url: "https://sync.humla.team",
          },
    cloud_workspace_members: () => [
      { id: "u1", email: "m@example.no", name: "Michael", role: "member" },
      { id: "u2", email: "kari@example.no", name: "Kari", role: "owner" },
    ],
    cloud_accept_invite: (args: unknown) => {
      console.log("[mock] accept", args);
      throw {
        reason: "two_factor_required",
        message: "This department requires two-factor authentication. Set it up in Settings → Account, then accept again.",
      };
    },
    cloud_decline_invite: (args: unknown) => console.log("[mock] decline", args),
    org_status: () => {
      const policy = policies
        ? {
            org_name: "Northwind",
            reason,
            local_only: true,
            retention_days: 90,
            telemetry_off: true,
            audio_forbidden: true,
            rules: kinds.map((kind) => ({ kind, source: "Northwind", reason })),
          }
        : {
            org_name: null,
            reason: null,
            local_only: false,
            retention_days: 0,
            telemetry_off: false,
            audio_forbidden: false,
            rules: [],
          };
      return {
        policy,
        orgs: policies ? [{ id: "o1", name: "Northwind", reason, vocabulary: [], workspaces: ["w1"] }] : [],
        org_policies: policies ? [{ org_id: "o1", workspaces: ["w1"], policy }] : [],
        governed: policies ? { w1: "Northwind" } : {},
        retention: policies ? { w1: 90 } : {},
      };
    },
  };
}

function devicePolicyIpc({ notice }: { notice: boolean }): Record<string, Handler> {
  const reason = "Recordings are not kept.";
  let due: { org_id: string; org_name: string } | null = notice ? { org_id: "o1", org_name: "Northwind" } : null;
  return {
    org_status: () => ({
      policy: {
        org_name: "Northwind",
        reason,
        local_only: false,
        retention_days: 0,
        telemetry_off: true,
        audio_forbidden: true,
        rules: [
          { kind: "telemetry_off", source: "Northwind", reason },
          { kind: "audio_forbidden", source: "Northwind", reason },
        ],
      },
      device: {
        org_name: "Northwind",
        reason,
        local_only: false,
        retention_days: 0,
        telemetry_off: true,
        audio_forbidden: false,
        rules: [{ kind: "telemetry_off", source: "Northwind", reason }],
      },
    }),
    org_audio_notice: () => due,
    org_audio_sweep: () => {
      due = null;
      return 9;
    },
    settings_get: (args) => {
      const key = (args as { key: string }).key;
      return key === "onboarding_completed" ? "true" : key === "keep_audio" || key === "telemetry_enabled" ? "false" : null;
    },
    stored_audio_stats: () => ({ notes: 4, files: 9, bytes: 312_000_000, noteIds: ["n1", "n2", "n3", "n4"] }),
  };
}

// `inDepartment` puts the active workspace in Northwind's department; off, it is
// another workspace, where the same settings are the user's own.
function localOnlyIpc({ inDepartment = true }: { inDepartment?: boolean } = {}): Record<string, Handler> {
  const reason = "Nothing leaves this Mac.";
  const barnevern = { id: "ws1", name: "Barnevern", role: "member", plan_status: "active" };
  const screenpartner = { id: "ws2", name: "Screenpartner", role: "owner", plan_status: "active" };
  const stored: Record<string, string> = {
    summary_provider: "anthropic",
    chat_provider: "openai",
    local_llm_model: "gemma4:12b-mlx",
    mcp_enabled: "true",
    webhook_enabled: "true",
  };
  const governed = {
    org_name: "Northwind",
    reason,
    local_only: true,
    retention_days: 0,
    telemetry_off: false,
    audio_forbidden: false,
    rules: [{ kind: "local_only", source: "Northwind", reason }],
  };
  const none = { ...governed, org_name: null, reason: null, local_only: false, rules: [] };
  return {
    cloud_status: () => ({
      ...DISCONNECTED,
      configured: true,
      logged_in: true,
      base_url: "https://sync.humla.team",
      user: { id: "u1", email: "m@example.no", name: "Michael", verified: true },
      current_workspace: inDepartment ? barnevern : screenpartner,
      workspaces: [barnevern, screenpartner],
    }),
    org_status: (args) => ({
      policy: (args as { workspaceId?: string | null })?.workspaceId === "ws1" ? governed : none,
      orgs: [{ id: "o1", name: "Northwind", reason, vocabulary: ["Barnevern", "Tiltaksplan"], workspaces: ["ws1"] }],
      org_policies: [{ org_id: "o1", workspaces: ["ws1"], policy: governed }],
      governed: { ws1: "Northwind" },
    }),
    settings_get: (args) => stored[(args as { key: string }).key] ?? null,
    get_transcribe_config: () => ({
      default: { provider: "deepgram", model: "nova-3" },
      per_language: {
        no: { provider: "groq", model: "whisper-large-v3-turbo" },
        sv: { provider: "local", model_id: "large-v3-turbo-q5", preset: "balanced", use_gpu: true },
        nn: { provider: "local", model_id: "pianissimo-no", preset: "quality", use_gpu: true },
      },
    }),
    local_models: () => [
      {
        id: "large-v3-turbo-q5",
        label: "Large v3 Turbo",
        sizeBytesHint: 574_000_000,
        kind: "multilingual",
        languages: [],
        languageCount: 99,
        detectsLanguage: true,
        engine: "whisper",
        downloaded: true,
        sizeBytes: 574_000_000,
        path: "/x",
      },
      {
        id: "nb-whisper-large-q5",
        label: "NB Whisper Large",
        sizeBytesHint: 1_159_237_632,
        kind: "language_specific",
        languages: ["no", "nn"],
        languageCount: 2,
        detectsLanguage: false,
        engine: "whisper",
        downloaded: true,
        sizeBytes: 1_159_237_632,
        path: "/x",
      },
      {
        id: "pianissimo-no",
        label: "Pianissimo",
        sizeBytesHint: 649_000_000,
        kind: "language_specific",
        languages: ["no", "nn"],
        languageCount: 2,
        detectsLanguage: false,
        engine: "parakeet",
        downloaded: true,
        sizeBytes: 649_000_000,
        path: "/x",
      },
      {
        id: "parakeet-v3",
        label: "Parakeet TDT v3",
        sizeBytesHint: 485_000_000,
        kind: "language_specific",
        languages: ["bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk"],
        languageCount: 25,
        detectsLanguage: true,
        engine: "parakeet",
        downloaded: false,
        sizeBytes: null,
        path: null,
      },
    ],
    mcp_server_path: () => "/Applications/Humla.app/Contents/MacOS/humla-mcp",
    webhook_get_endpoint: () => ({ url: "http://localhost:8787/ingest", headers: [] }),
    local_llm_list_models: () => ["gemma4:12b-mlx"],
  };
}

function twoFactorIpc(enabled: boolean) {
  const acme: CloudWorkspace = {
    id: "w1",
    name: "Acme",
    role: "admin",
    plan_status: "active",
    require_2fa: enabled,
  };
  const secure = { id: "w9", name: "Secure Co" };
  return {
    cloud_status: () => ({
      ...DISCONNECTED,
      configured: true,
      logged_in: true,
      base_url: "https://sync.humla.team",
      user: { id: "u1", email: "m@example.no", name: "Michael", verified: true },
      current_workspace: acme,
      workspaces: [acme],
      two_factor: {
        available: true,
        enabled,
        recovery_codes_left: enabled ? 7 : 0,
        required_by: enabled ? [{ id: "w1", name: "Acme" }] : [secure],
      },
      locked_workspaces: enabled ? [] : [secure],
    }),
    cloud_workspace_members: () => [
      { id: "u1", email: "m@example.no", name: "Michael", role: "admin" },
      { id: "u2", email: "ola@example.no", name: "Ola Nordmann", role: "member" },
      { id: "u3", email: "kari@example.no", name: "Kari", role: "owner" },
    ],
    cloud_two_factor_members: () => ({ u1: enabled, u2: false, u3: true }),
    cloud_two_factor_setup: () => DEMO_TWO_FACTOR_SETUP,
    cloud_two_factor_enable: () => DEMO_RECOVERY_CODES,
    cloud_two_factor_recovery_codes: () => DEMO_RECOVERY_CODES,
  };
}

const params = new URLSearchParams(location.search);
const which = params.get("case") ?? "recommended";
const scenario = CASES[which] ?? CASES.recommended;

// The theme axes are attributes on <html> — exactly what palette.ts and theme.ts
// write at runtime — so the harness sets them the same way instead of faking a
// store. ?palette=<id> picks the design, ?theme=light|dark pins the mode
// (omitted = follow the OS, which is what "System" does in the app).
document.documentElement.setAttribute("data-palette", params.get("palette") ?? "warm");
const mode = params.get("theme");
if (mode === "light" || mode === "dark") {
  document.documentElement.setAttribute("data-theme", mode);
}

// ?lang=nb|zh-Hans renders the interface in that language, through the same
// answer the app hydrates from.
const lang = params.get("lang");
const langLocale: InterfaceLocale = isInterfaceLocale(lang) ? lang : "en";
const langAnswer = { choice: lang, locale: langLocale, managed: null };
activateLocale(langLocale);

if (scenario.route) {
  // A whole-app scenario needs every command the boot path fires, which is the
  // unit tests' problem too — so it borrows their answers rather than growing a
  // second set here.
  //
  // `?palette=` / `?theme=` have to be answered as SETTINGS, not stamped on
  // <html>: the real app hydrates both from `settings_get` on boot, so the
  // attributes the harness wrote above are overwritten a tick later and the
  // whole theme axis silently stops working for these scenarios. Answering the
  // rows instead puts them through the app's own path, which is what a route
  // scenario is for. `onboarding_completed` has to be carried through with
  // them — a `settings_get` handler here replaces `mockTauri`'s entirely, and
  // without it every note scenario opens on the wizard.
  mockTauri({
    interface_language_get: () => langAnswer,
    ...scenario.ipc,
    settings_get: (args) => {
      const key = (args as { key?: string } | undefined)?.key;
      if (key === "palette") return params.get("palette");
      if (key === "theme") return mode;
      if (key === "onboarding_completed") return "true";
      return scenario.ipc.settings_get?.(args) ?? null;
    },
  });
} else {
  mockIPC(async (cmd, args) => {
    if (cmd in scenario.ipc) return scenario.ipc[cmd](args);
    if (cmd === "interface_language_get") return langAnswer;
    if (cmd === "settings_set") {
      console.log("[mock] settings_set", args);
      return null;
    }
    if (cmd === "settings_get") return null;
    if (cmd.startsWith("plugin:")) return undefined;
    return null;
  });
}

scenario.seed?.();

const ctx = {
  stepId: scenario.step,
  index: scenario.step ? STEP_ORDER.indexOf(scenario.step) : 0,
  total: STEP_ORDER.length,
  goNext: () => console.log("[mock] goNext"),
  goBack: () => {},
  goTo: () => {},
  canGoBack: true,
  complete: () => {},
} as unknown as StepContext;

// A wrapper MUST mirror the real container the component lives in. This one is
// the wizard shell (Onboarding.tsx: the `flex-1 … flex items-center
// justify-center px-6 py-16` canvas), and is the default for wizard steps.
// StepShell is `w-full max-w-lg` and centres its own contents but never
// itself, so a plain block wrapper pins the whole step to the left edge — a
// harness artefact that looks exactly like a layout bug in the component under
// review. Scenarios for non-wizard components bring their own `wrap`.
const onboardingCanvas = (node: React.ReactNode) => (
  <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center px-6 py-16">
    {node}
  </div>
);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider i18n={i18n}>
    <div className="relative h-screen w-full flex flex-col bg-[var(--color-canvas)]">
      <p hidden={which === "home"} className="pt-4 text-center text-xs text-[var(--color-text-muted)]">
        mock case: <code>{which}</code> — {Object.keys(CASES).join(" · ")}
      </p>
      {scenario.route ? (
        <MemoryRouter initialEntries={[scenario.route]}>
          <App />
        </MemoryRouter>
      ) : (
        (scenario.wrap ?? onboardingCanvas)(scenario.render(ctx))
      )}
    </div>
    </I18nProvider>
  </StrictMode>,
);
