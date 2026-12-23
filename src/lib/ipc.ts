import { invokeCommand as invoke, readFailure } from "./commandError";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Provider, SummaryProvider } from "./providers";
import type { SpeakerLabelStat } from "./speakerSuggest";
import { targetFolderId, targetNoteId, type ChatTarget } from "./chatTarget";
import type { AdminContent, AdminOrg, AudioSweep, OrgStatus, OrgTemplateDraft } from "./orgPolicy";

export type CopilotStatus = {
  login: string | null;
  cliPath: string | null;
  cliVersion: string | null;
  /** Why the CLI last failed to start, if it did. */
  cliError: string | null;
  /** Whether the CLI found is Humla's own download of `downloadVersion`. */
  cliIsDownload: boolean;
  downloadVersion: string;
};
export type CopilotDeviceCode = { userCode: string; verificationUri: string; expiresIn: number };
export type CopilotSignInEvent = {
  status: "signed_in" | "denied" | "expired" | "failed";
  login: string | null;
  message: string | null;
};
export type CopilotCliDownloadEvent = {
  status: "progress" | "done" | "failed";
  fraction: number | null;
  message: string | null;
};
export type CopilotModel = {
  id: string;
  name: string;
  vendor: string | null;
  /** Premium requests per call relative to the base rate; 0 is included. */
  multiplier: number | null;
};

/** The `(noteId, folderId)` pair every chat command sends, derived in ONE place
 *  so no call site can pair a folder id with a note scope. `chatTarget.ts` imports
 *  only a type from here, so this direction of the cycle carries no runtime edge. */
function targetIds(target: ChatTarget): { noteId: string | null; folderId: string | null } {
  return { noteId: targetNoteId(target), folderId: targetFolderId(target) };
}

export type Note = {
  id: string;
  title: string;
  body: string;
  transcript: string;
  summary: string;
  audio_path: string | null;
  summary_preset: string;
  folder_id: string | null;
  // ISO 639-1 code or "auto". Empty string means "fall back to the global
  // language setting" — used by pre-feature notes and as the create-time
  // sentinel before the user makes an explicit choice.
  language: string;
  // Per-note override for summary provider. Empty string = use global
  // setting; same convention as `language`.
  summary_provider: string;
  // Optional speaker count hint passed to the offline diarizer. `null`
  // means auto-detect (the default); a positive integer pins the cluster
  // count via VBx's `withSpeakers(exactly:)`. Most reliable fix for
  // dominant-speaker conversations where auto collapses to 1 cluster.
  expected_speakers: number | null;
  // ISO 639-1 code the STT provider reported for the recording (issue #167),
  // decided by a length-weighted vote across chunks. Only set for notes
  // captured on `auto`; null on explicit-language notes, on providers that
  // don't report one, and on recordings too bilingual to call. Derived and
  // local-only — never synced (ADR 0002).
  detected_language: string | null;
  created_at: number;
  updated_at: number;
  // Cloud sync: PocketBase user id of the note's creator. Empty for
  // local-only / pre-sync notes. Resolved to a name (via the workspace member
  // list) for "created by" attribution in shared workspaces.
  owner: string;
  // Cloud sync: which workspace this note belongs to. Empty = Personal /
  // local-only (private to this device). Non-empty = shared with that
  // workspace's members. Note lists are scoped to the active workspace.
  workspace_id: string;
  // Readable only by `owner`, inside the workspace it already belongs to (#191).
  // Meaningless on a Personal note, which is private by definition. A shared note
  // flipped private is WITHDRAWN from teammates: their local copy is deleted on
  // their next pull, not merely hidden.
  private: boolean;
  // Members a private note is also readable by (#232), as user ids. Empty on a
  // private note = its author alone; always empty on a shared one.
  shared_with: string[];
  // Soft-delete timestamp (ms) when the note is in the Trash; null/absent = live.
  deleted_at?: number | null;
  // Optional Client tag (issue #43). null = untagged. Independent of folder_id.
  client_id?: string | null;
  // The clean transcript (#217) as the backend stores it; read it through
  // `ipc.cleanView`, never parse it here.
  clean_transcript?: string;
};

export type NoteRevision = {
  id: string;
  note_id: string;
  title: string;
  body: string;
  transcript: string;
  summary: string;
  created_at: number;
};

export type Folder = {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
};

// A Client (issue #43): who a Note is about. Same shape as Folder on the wire;
// workspace_id is backend-only and omitted here.
export type Client = {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
};

// ⋯ → Save audio… (#224): every take's audio joined into one file. Mirrors
// `AudioFormat` / `TakeAudio` in `commands/export.rs`.
export type AudioFormat = "m4a" | "wav";

// One take as the sheet lists it; `durationMs` is null when its audio is no
// longer on this device, and the saved file leaves it out.
export type TakeAudio = {
  index: number;
  durationMs: number | null;
};

// Note export (issue #18). One combined file; content selection + format +
// speaker-label toggle. Mirrors `ExportFormat` in `commands/export.rs`.
export type ExportFormat = "markdown" | "txt" | "pdf";

export type ExportSpec = {
  // Destination chosen in the native save panel.
  path: string;
  format: ExportFormat;
  includeSummary: boolean;
  includeTranscript: boolean;
  includeNotes: boolean;
  // When false, the leading `Label: ` prefix is stripped from each
  // transcript line in the export.
  includeSpeakerLabels: boolean;
  // The clean transcript (#217) in place of the verbatim one, where the note
  // has one.
  cleanTranscript: boolean;
};

/** The webhook endpoint as Settings reads it (#213): the URL and each header's
 *  name. Header values are write-only, like API keys. */
export type WebhookEndpoint = {
  url: string;
  headers: string[];
};

/** The webhook endpoint as Settings saves it. A header whose `value` is null
 *  keeps the value already stored under that name. */
export type WebhookEndpointInput = {
  url: string;
  headers: { name: string; value: string | null }[];
};

/** `managed`: the locale a configuration profile sets as the default, or null. */
export type InterfaceLanguage = { choice: string | null; locale: string; managed: string | null };

export type SettingsKey =
  | "language"
  | "default_summary_preset"
  | "diarize_model"
  | "community1_threshold"
  // The offer to switch to Nemotron 3 that an upgraded install gets: "pending"
  // (written by the upgrade migration), "accepted" or "declined".
  | "nemotron_offer"
  // "declined" once the Home card offering System Audio Recording to a Screen
  // Recording user was turned down.
  | "system_audio_offer"
  // "seen" once the explanation of meeting detection (#88) was shown, in the
  // onboarding wizard or as Home's card.
  | "meeting_notice"
  // "true" once Humla has read the calendar. Home's Hide writes "false", which
  // stops it saying that the calendar can't be read any more.
  | "calendar_connected"
  // Whether a notification offers to take notes when a meeting on the calendar
  // starts. Default on; only the string "false" turns it off.
  | "calendar_prompts"
  // "seen" once the calendar was offered, in the onboarding wizard or on Home.
  | "calendar_notice"
  | "keep_audio"
  // Skip transcription while recording and run it later from the note's
  // Transcribe action (#146). Only ever in force while `keep_audio` is on —
  // deferring on a device that stores no audio would discard the meeting — so
  // Settings doesn't show it until retention is.
  | "transcribe_manually"
  // Hold a system-sleep power assertion while a capture runs (#180).
  | "keep_awake"
  // Clean transcripts (#217): after a recording, a model writes a clean read
  // of the transcript for the reader's Clean view. Default on; only the
  // string "false" turns it off.
  | "clean_transcripts"
  // Which model cleans transcripts (#217): "<provider>:<model>", or "" for
  // the default (src/lib/cleanModel.ts).
  | "clean_model"
  // A model checks speaker changes that cut a sentence and moves the words to
  // whoever said them (#217). Default on; only the string "false" turns it
  // off. Mirrors `clean::speaker_check_enabled`.
  | "speaker_check"
  // Which version the Transcript tab shows: "clean" (default) or "verbatim".
  // Remembered across notes; owned by the tab's own switch.
  | "transcript_view"
  // Cloud/teams: upload a finished recording's audio to its workspace note
  // so teammates can play it back. Default on; only the string "false"
  // disables it on the upload path. Surfaced in the Account section.
  | "sync_audio"
  | "custom_vocabulary"
  | "summary_model"
  // The Anthropic summary model (#183). Chat reuses `chat_model`, as OpenAI does.
  | "anthropic_model"
  // GitHub Copilot's model for summaries and titles, and for chat (#227). Its
  // own keys: Copilot's ids overlap OpenAI's and Anthropic's without meaning
  // the same thing. Unset means "auto".
  | "copilot_model"
  | "copilot_chat_model"
  // The custom OpenAI-compatible endpoint (#173): one base URL, used as typed
  // and shared by summaries, chat and transcription, and a model per surface
  // (transcription's lives in its `transcribe_config` entry). The key is in the
  // Keychain under the `custom` provider.
  | "custom_base_url"
  | "custom_model"
  | "custom_chat_model"
  | "summary_provider"
  | "local_llm_base_url"
  | "local_llm_model"
  | "local_llm_think"
  // AI Chat provider (issue #44). Independent of the summary/STT provider.
  // "openai" (cloud, shared OpenAI key) or "ollama" (local). The local
  // endpoint reuses `local_llm_base_url`; `chat_model` holds the active
  // provider's model.
  | "chat_provider"
  | "chat_model"
  // The local embedder for semantic retrieval (#179). Both empty by default,
  // meaning "the chat server, embeddinggemma" — right for Ollama, and the only
  // way to reach every other runtime, which either serves no `/v1/embeddings`
  // at all (mlx_lm.server) or names the model differently (LM Studio).
  // Cloud chat ignores both: its embedder is text-embedding-3-small.
  | "embed_base_url"
  | "embed_model"
  | "theme"
  | "palette"
  | "developer_mode"
  // MCP integration (#172). Off until explicitly enabled: the `humla-mcp`
  // server process reads this key on every call, so the switch takes effect
  // without restarting the MCP client.
  | "mcp_enabled"
  // Send to webhook (#213). Off until enabled; it decides whether a note's ⋯
  // menu offers the send. The endpoint itself is a secret and lives in the
  // Keychain (`webhookGetEndpoint`), never in this table.
  | "webhook_enabled"
  | "silence_rms_threshold"
  // Menu-bar mode (#21). `close_to_tray` off means the close button still
  // quits; on, it hides the window and drops the Dock icon so a tray- or
  // hotkey-started recording can outlive the window. `record_hotkey` holds the
  // global accelerator ("" = off, absent = never set, so the default applies) —
  // written through `recordHotkeySet`, never `setSetting`, because registering
  // it with the OS can fail and that has to be reported.
  | "close_to_tray"
  | "record_hotkey"
  // Meeting detection (#83). Default on; only the string "false" turns it off.
  // Writing it, or `developer_mode`, restarts the monitor (`mic_monitor::refresh`).
  | "auto_detect_meetings"
  // Onboarding wizard (v0.31): completion flag + resume cursor. Both are
  // plain settings rows so the grandfathering migration and the frontend
  // takeover guard read the same source of truth.
  | "onboarding_completed"
  | "onboarding_step"
  // Anonymous onboarding counters. UNSET MEANS OFF — that is what grandfathers
  // installs made before the feature existed (they were promised no telemetry and
  // never see the wizard again). Written by the wizard footer, which is also the
  // disclosure, so the user is always told before anything is sent.
  | "telemetry_enabled";

export type TranscribeProvider = Provider;

// Mirror of the Rust `crate::stt::ProviderConfig` tagged union, one variant
// per STT provider; `local` carries the extra preset + GPU fields it needs.
// `custom` takes its base URL from the `custom_base_url` setting.
export type ProviderConfig =
  | { provider: "openai"; model: string; base_url?: string }
  | { provider: "local"; model_id: string; preset: string; use_gpu: boolean }
  | { provider: "deepgram"; model: string; base_url?: string }
  | { provider: "groq"; model: string }
  | { provider: "custom"; model: string };

/** One half of the custom endpoint's Test (`custom_endpoint::Probe`). */
export type CustomProbe = { outcome: "ok" | "failed" | "skipped"; message: string };

// Mirror of the Rust `crate::stt::TranscribeConfig`. Wraps a default
// ProviderConfig plus a map of per-language overrides keyed by ISO 639-1
// code (matching Note.language and the global `language` setting).
// Resolution at recording time: per_language[lang] ?? default. The "auto"
// pseudo-language always resolves to default.
export type TranscribeConfig = {
  default: ProviderConfig;
  per_language: Record<string, ProviderConfig>;
};

export type SummaryPrompt = {
  id: string;
  name: string;
  content: string;
  // Snake-case from Rust serde — keep as-is to avoid an extra map step.
  // The UI rarely needs these timestamps; they're here so we can sort
  // or display "edited X ago" later if useful.
  created_at: number;
  updated_at: number;
  /** The workspace it is shared in; empty for a personal template. */
  workspace_id?: string;
  /** Set on an organisation's template, which is read-only. */
  org_id?: string;
  /** The departments an organisation template is offered in; empty is all. */
  org_workspaces?: string[];
};

export type LocalModelStatus = {
  id: string;
  label: string;
  sizeBytesHint: number;
  kind: "multilingual" | "language_specific";
  /** The language codes a language-specific model supports; empty for a multilingual one. */
  languages: string[];
  languageCount: number;
  detectsLanguage: boolean;
  /** Whisper takes the quality setting; Parakeet runs on the Neural Engine and takes none. */
  engine: "whisper" | "parakeet";
  downloaded: boolean;
  sizeBytes: number | null;
  path: string | null;
};

export type LocalModelProgress = {
  modelId: string;
  received: number;
  total: number | null;
};

export type LocalModelDownloadError = {
  modelId: string;
  message: string;
  /** The user stopped it (`localModelCancel`); nothing went wrong. */
  cancelled: boolean;
};

export type DiarizeModelStatus = {
  downloaded: boolean;
  // Nemotron 3's files are on disk but not warmed up for this macOS build and
  // sidecar.
  needsWarmUp: boolean;
  // Why the last warm-up under this macOS build and sidecar failed.
  warmUpError: string | null;
  sizeBytes: number | null;
  path: string | null;
};

export type DiarizeDownloadProgress = {
  fraction: number;
  // `warming` is Nemotron 3's one-time Neural Engine compile after the
  // download, which reports no fraction.
  phase: "listing" | "downloading" | "compiling" | "warming";
  // Every engine shares the diarize_download_progress channel; the frontend
  // filters by this field.
  engine: DiarizeEngine;
};

export type DiarizeEngine = "community1" | "nemotron3";

// Word-level timing in stream-absolute milliseconds. Drives the
// playback view's word-by-word highlight when present. Empty for
// chunks transcribed via OpenAI's streaming API (no word data
// exposed) or older recordings made before timestamps were enabled.
export type TimelineWord = {
  text: string;
  start_ms: number;
  end_ms: number;
};

// One entry per VAD-bounded chunk. `startMs` / `endMs` are the
// chunk's bounds in the merged playback timeline; mic and sys chunks
// can overlap, so the player highlights every chunk whose interval
// brackets the current playhead. `words` (when populated) lets the
// player highlight each word as audio passes through it.
//
// Unlike `TimelineWord` below, the backend's `TimelineEntry` carries
// `#[serde(rename_all = "camelCase")]`, so these two bounds cross the wire
// as `startMs`/`endMs` — matching `sessionId`/`sessionIndex`/`chunkIdx`
// below, not the snake_case `TimelineWord` fields.
export type TimelineEntry = {
  startMs: number;
  endMs: number;
  label: string;
  text: string;
  words: TimelineWord[];
  // Which recording session (#16) this entry belongs to, and its 0-based
  // index within that session's own timeline. `noteTimeline` concatenates
  // every session's timeline into one merged document so the reader never
  // hides text; `startMs` / `endMs` / word times stay session-*local*, so
  // the player only karaoke-matches the active session's entries against the
  // one playback.wav it has loaded.
  sessionId: string;
  sessionIndex: number;
  chunkIdx: number;
};

// What a clean pass did (#217): segments the model rewrote, and how many of
// them a guard kept verbatim.
export type CleanOutcome = { segments: number; keptVerbatim: number };

// What a clean pass is asked to do (#217); mirrors `clean::CleanRequest`.
// "auto": nobody pressed anything (Clean opened on entries without a clean
// read), so a Copilot note is left alone. "missing": the entries without one,
// asked for. "all": every entry anew.
export type CleanRequest = "auto" | "missing" | "all";

// The Clean view of a note (#217); mirrors `clean::CleanView`. Per take, its
// paragraphs ("turn") and the verbatim stretches no paragraph covers yet
// ("gap"), in the order they were said.
export type CleanItem =
  | { kind: "turn"; id: string; speaker: string; text: string; startMs: number; edited: boolean }
  | { kind: "gap"; speaker: string; text: string; startMs: number; words: number };
export type CleanTakeView = {
  sessionId: string;
  items: CleanItem[];
  // The verbatim changed under paragraphs the user edited.
  stale: boolean;
};
export type CleanView = {
  takes: CleanTakeView[];
  words: number;
  cleanedWords: number;
  // Paragraphs the user edited or gave another speaker.
  edited: number;
  // Stored by another version of Humla: neither shown nor written.
  unreadable: boolean;
};
// A change to one paragraph; mirrors `clean::CleanEdit`.
export type CleanEdit = { text?: string; speaker?: string };

// Outcome of the on-open orphaned-text repair (#169). `coversTranscript` is
// the backend's own comparison of `note.transcript` against what the merged
// timelines project — the client never re-derives the grouping rule to work
// this out, because the two rules differ deliberately (Rust groups on label,
// `groupTimeline` on label *and* session).
export type TimelineRepair = {
  repaired: boolean;
  coversTranscript: boolean;
};

// One recording session (a single recording_start→stop cycle) for a note.
// Drives the playback carousel + the styled reader's session dividers.
export type NoteSession = {
  id: string;
  index: number;
  startedAt: string;
  durationMs: number;
  streams: string[];
  hasPlayback: boolean;
  // Whether pressing Transcribe would do anything for this take (#146):
  // untranscribed AND still holding the raw streams a replay reads. The
  // backend owns both halves so the UI never has to reason about retention
  // rules — and there is deliberately no separate `transcribed` field, since
  // nothing renders a per-take pending badge (out of scope in #146) and an
  // exported field nothing reads is a surface to keep honest for nothing.
  canTranscribe: boolean;
  // Whether pressing Re-transcribe would do anything: the raw streams are
  // still on disk, whether or not this take already has text. Implied by
  // `canTranscribe`, and still its own field so the "which takes does a run
  // cover" rule lives only in `sessions::takes_to_transcribe`.
  canRetranscribe: boolean;
};

// What a "delete stored audio for existing notes" sweep would remove (#24).
// `notes` counts only notes that actually hold audio, so the confirm can be
// specific about an irreversible action.
export type StoredAudioStats = {
  notes: number;
  files: number;
  bytes: number;
  noteIds: string[];
};

export const ipc = {
  listNotes: () => invoke<Note[]>("notes_list"),
  getNote: (id: string) => invoke<Note>("notes_get", { id }),
  createNote: (folderId?: string | null) =>
    invoke<Note>("notes_create", { folderId: folderId ?? null }),
  updateNote: (
    id: string,
    patch: Partial<Pick<Note, "title" | "body" | "transcript" | "summary" | "summary_preset" | "language" | "summary_provider" | "expected_speakers">>,
  ) => invoke<void>("notes_update", { id, patch }),
  deleteNote: (id: string) => invoke<void>("notes_delete", { id }),
  moveNote: (id: string, folderId: string | null) =>
    invoke<void>("notes_move", { id, folderId }),
  // Reassign a note to a workspace ("" = Personal/local-only).
  // `workspaceName` only words a refusal; the backend keeps no names.
  setNoteWorkspace: (id: string, workspaceId: string, workspaceName?: string) =>
    invoke<void>("notes_set_workspace", { id, workspaceId, workspaceName: workspaceName ?? null }),
  // Who can read the note inside its workspace (#191, #232): everyone, or its
  // author plus `sharedWith`. Also banks everyone-or-restricted as that
  // workspace's default for the next note.
  setNoteAccess: (id: string, isPrivate: boolean, sharedWith: string[]) =>
    invoke<void>("notes_set_access", { id, private: isPrivate, sharedWith }),
  // When the note happened, epoch ms.
  setNoteDate: (id: string, createdAt: number) =>
    invoke<void>("notes_set_date", { id, createdAt }),
  // Trash (soft-delete) — list / restore / permanently delete.
  listTrashedNotes: () => invoke<Note[]>("notes_list_trash"),
  restoreNote: (id: string) => invoke<Note>("notes_restore", { id }),
  purgeNote: (id: string) => invoke<void>("notes_purge", { id }),
  // Version history (local) — list saved revisions / restore one.
  noteRevisions: (id: string) => invoke<NoteRevision[]>("notes_revisions", { id }),
  restoreNoteRevision: (id: string, revisionId: string) =>
    invoke<Note>("notes_restore_revision", { id, revisionId }),

  listFolders: () => invoke<Folder[]>("folders_list"),
  createFolder: (name: string) => invoke<Folder>("folders_create", { name }),
  renameFolder: (id: string, name: string) =>
    invoke<void>("folders_rename", { id, name }),
  deleteFolder: (id: string) => invoke<void>("folders_delete", { id }),

  // Clients (issue #43) — mirror the folder methods. deleteClient un-tags the
  // client's notes (never deletes them); setNoteClient assigns/clears a note's
  // client (null = untag).
  listClients: () => invoke<Client[]>("clients_list"),
  createClient: (name: string) => invoke<Client>("clients_create", { name }),
  renameClient: (id: string, name: string) => invoke<void>("clients_rename", { id, name }),
  deleteClient: (id: string) => invoke<void>("clients_delete", { id }),
  setNoteClient: (id: string, clientId: string | null) =>
    invoke<void>("notes_set_client", { id, clientId }),

  getSetting: (key: SettingsKey) => invoke<string | null>("settings_get", { key }),
  webhookGetEndpoint: () => invoke<WebhookEndpoint>("webhook_get_endpoint"),
  webhookSetEndpoint: (endpoint: WebhookEndpointInput) =>
    invoke<void>("webhook_set_endpoint", { endpoint }),
  /** Where a send would go — host and non-default port only — for the
   *  confirmation to name. Rejects when no endpoint is saved. */
  webhookDestination: () => invoke<string>("webhook_destination"),
  /** POST the note as it is in the database. Flush the view's queued edits
   *  first (`flushEdits`), or the receiver gets an older copy. */
  webhookSendNote: (noteId: string) => invoke<void>("webhook_send_note", { noteId }),
  setSetting: (key: SettingsKey, value: string) => invoke<void>("settings_set", { key, value }),
  /** The interface language: the user's pick (`null` = match macOS) and what it resolves to. */
  interfaceLanguageGet: () => invoke<InterfaceLanguage>("interface_language_get"),
  /** `""` goes back to matching macOS. */
  interfaceLanguageSet: (choice: string) =>
    invoke<InterfaceLanguage>("interface_language_set", { choice }),
  /** Report one anonymous milestone. Fire-and-forget: the backend gates on the
   *  setting and on a once-per-install marker, so callers may call it freely and
   *  never need to know whether anything was sent. */
  telemetryEvent: (event: string) => invoke<void>("telemetry_event", { event }),
  /** The global record accelerator in force (`""` = off). */
  recordHotkeyGet: () => invoke<string>("record_hotkey_get"),
  /** Register `accel` (`""` clears) and persist it. Rejects when the OS refuses
   *  the combination — another app already owns it — leaving the previous one
   *  in place. */
  recordHotkeySet: (accel: string) => invoke<void>("record_hotkey_set", { accel }),
  /** Whether Humla's own login item is installed (#207). */
  launchAtLoginGet: () => invoke<boolean>("launch_at_login_get"),
  launchAtLoginSet: (on: boolean) => invoke<void>("launch_at_login_set", { on }),
  /** Whether this Mac can run meeting detection (macOS 14 and later). */
  meetingDetectionSupported: () => invoke<boolean>("meeting_detection_supported"),
  appDataDir: () => invoke<string>("app_data_dir"),
  // CPU architecture of the running process ("aarch64", "x86_64", …).
  // Onboarding uses it to steer Intel Macs toward cloud transcription.
  systemArch: () => invoke<string>("system_arch"),
  // Absolute path to the bundled `humla-mcp` executable, so Settings can offer
  // a config snippet that actually works on this install (#172).
  mcpServerPath: () => invoke<string>("mcp_server_path"),
  noteDiagnosticsDir: (noteId: string) =>
    invoke<string>("note_diagnostics_dir", { noteId }),
  noteAudioDir: (noteId: string) =>
    invoke<string>("note_audio_dir", { noteId }),
  noteAudioFiles: (noteId: string) =>
    invoke<string[]>("note_audio_files", { noteId }),
  // Honest keep_audio (#24): what a cleanup sweep would remove across every
  // note, and the sweep itself (returns the file count removed). Audio only —
  // transcripts, timelines and chunk timings survive.
  storedAudioStats: () => invoke<StoredAudioStats>("stored_audio_stats"),
  deleteStoredAudio: () => invoke<number>("delete_stored_audio"),
  noteDiagnosticsFiles: (noteId: string) =>
    invoke<string[]>("note_diagnostics_files", { noteId }),
  notePlaybackPath: (noteId: string) =>
    invoke<string | null>("note_playback_path", { noteId }),
  // Recording sessions (#16): list a note's takes, and resolve a specific
  // take's playback.wav for the session-switched player.
  noteSessions: (noteId: string) =>
    invoke<NoteSession[]>("note_sessions", { noteId }),
  noteSessionPlaybackPath: (noteId: string, sessionId: string) =>
    invoke<string | null>("note_session_playback_path", { noteId, sessionId }),
  // Which notes hold at least one recording session. One sweep for the whole
  // library, so the note views can tell a recorded note from a typed one
  // without a per-note `noteSessions` call.
  notesWithRecordings: () => invoke<string[]>("notes_with_recordings"),
  // Deferred transcription (#146): replay this note's takes through the
  // provider, oldest first. Progress arrives on `transcribe_status`, not
  // `recording_status` — a recording on another note may be running the whole
  // time.
  //
  // "pending" finishes what a "Transcribe manually" capture left waiting;
  // "all" re-runs every take that still has its audio, replacing text the note
  // already had (for a recording that came back off the wrong language or
  // model). The backend snapshots a note revision before an "all" run, so it
  // is undoable from the note's history.
  transcribeNote: (noteId: string, scope: "pending" | "all") =>
    invoke<void>("transcribe_note", { noteId, scope }),
  // Cloud audio sync: upload a finished recording to its workspace, or pull a
  // shared note's audio down for local playback.
  uploadNoteAudio: (noteId: string) => invoke<void>("cloud_upload_note_audio", { noteId }),
  downloadNoteAudio: (noteId: string) => invoke<boolean>("cloud_download_note_audio", { noteId }),
  // Per-session asset sync (#16): upload every take's assets after a recording
  // / re-diarize, or pull a shared note's sessions (rebuilds sessions.json +
  // fetches each take's playback + timeline). Returns true when sessions landed.
  uploadNoteSessions: (noteId: string) => invoke<void>("cloud_upload_note_sessions", { noteId }),
  downloadNoteSessions: (noteId: string) =>
    invoke<boolean>("cloud_download_note_sessions", { noteId }),
  // Opportunistic repair on note open: attach any per-session asset the server
  // is missing, re-sending nothing it already has. Covers the post-recording
  // upload never having run (app quit, network down) — without it, a stranded
  // timeline is stranded for good and teammates never see the speaker labels.
  repairNoteSessions: (noteId: string) =>
    invoke<void>("cloud_repair_note_sessions", { noteId }),
  // Who (if anyone) is currently recording a shared note. null = nobody, a
  // Personal note, or the cloud isn't configured. Drives the recording-lock
  // banner + disabled Record button so teammates don't record the same note.
  noteRecordingStatus: (noteId: string) =>
    invoke<RecordingLockStatus | null>("cloud_note_recording_status", { noteId }),
  // The rename picker's two suggestion halves (#116): every distinct speaker
  // label in the active workspace with usage counters, and the workspace member
  // names. Fetched once per strip mount; ranking and filtering happen in TS
  // (`lib/speakerSuggest.ts`). `speakerRoster` is best-effort by design and
  // serves a cached roster when offline — unlike `cloudApi.workspaceMembers`,
  // which member management needs to fail loudly.
  speakerLabelStats: () => invoke<SpeakerLabelStat[]>("speaker_label_stats"),
  speakerRoster: () => invoke<string[]>("cloud_speaker_roster"),
  // The name to prefill when renaming the literal `You:` label (#116 part 2):
  // `user_display_name` → workspace account name → macOS full name. The cloud
  // name is passed in because the store already holds it, so the prefill never
  // waits on the network.
  speakerDefaultName: (cloudName: string | null) =>
    invoke<string | null>("speaker_default_name", { cloudName }),
  // Restart the app. NOT `relaunch()` from @tauri-apps/plugin-process: Tauri
  // re-execs only after the `RunEvent::Exit` callback returns, and ours never
  // returns (it `_exit(0)`s past whisper.cpp's GGML Metal destructor), so the
  // plugin's relaunch closed the app without ever bringing it back. The Rust
  // side spawns the replacement first. Never resolves — the process is gone.
  relaunchApp: () => invoke<void>("app_relaunch"),
  noteTimeline: (noteId: string) =>
    invoke<TimelineEntry[]>("note_timeline", { noteId }),
  // Clean a note's transcript (#217): a model rewrites it as a clean read
  // (fillers, stutters and false starts gone, grammar mended) for the
  // reader's Clean view. Progress arrives on `clean_status`.
  cleanNote: (noteId: string, request: CleanRequest) =>
    invoke<CleanOutcome>("note_clean", { noteId, request }),
  // Whether the note's summary provider is set up to clean with; the reader
  // shows no Clean view without one.
  cleanAvailable: (noteId: string) => invoke<boolean>("note_clean_available", { noteId }),
  cleanView: (noteId: string) => invoke<CleanView>("note_clean_view", { noteId }),
  // Rewrite a paragraph or give it another speaker. An edited paragraph stays
  // as it is when the note is cleaned again, unless the user asks to replace it.
  cleanEdit: (noteId: string, sessionId: string, turnId: string, edit: CleanEdit) =>
    invoke<void>("note_clean_edit", { noteId, sessionId, turnId, edit }),
  // Repair transcript text no session timeline accounts for (#169), and report
  // whether a gap remains. Call this BEFORE `noteTimeline` on open: the four
  // paths that rebuild the transcript from the timelines would otherwise
  // delete that text on the first click, and `coversTranscript: false` is what
  // switches the reader to the plain view so nothing stays hidden.
  noteTimelineRepair: (noteId: string) =>
    invoke<TimelineRepair>("note_timeline_repair", { noteId }),
  noteTimelineRename: (noteId: string, oldLabel: string, newLabel: string) =>
    invoke<void>("note_timeline_rename", { noteId, oldLabel, newLabel }),
  noteTimelineSetChunkLabel: (
    noteId: string,
    sessionId: string,
    chunkIdx: number,
    newLabel: string,
  ) =>
    invoke<void>("note_timeline_set_chunk_label", {
      noteId,
      sessionId,
      chunkIdx,
      newLabel,
    }),
  // Rewrite one rendered turn's text (#170). Takes the whole run of chunk
  // indices `groupTimeline` merged into that turn, so a multi-entry turn is one
  // atomic call: the backend writes the text into the lowest index, empties the
  // rest, drops their word timings, and re-derives `note.transcript` from every
  // session's timeline — which is what stops an edit from orphaning the source
  // it is rendered from.
  noteTimelineSetChunkText: (
    noteId: string,
    sessionId: string,
    chunkIdxs: number[],
    newText: string,
  ) =>
    invoke<void>("note_timeline_set_chunk_text", {
      noteId,
      sessionId,
      chunkIdxs,
      newText,
    }),
  noteTimelineDeleteChunk: (noteId: string, sessionId: string, chunkIdx: number) =>
    invoke<void>("note_timeline_delete_chunk", { noteId, sessionId, chunkIdx }),
  openInFinder: (path: string) => invoke<void>("open_in_finder", { path }),
  // Write a note's selected content to the chosen path as one combined file.
  exportNote: (noteId: string, spec: ExportSpec) =>
    invoke<void>("export_note", { noteId, spec }),
  noteAudioExportInfo: (noteId: string) =>
    invoke<TakeAudio[]>("note_audio_export_info", { noteId }),
  // Save the note's audio to the path chosen in the native save panel.
  exportNoteAudio: (noteId: string, spec: { path: string; format: AudioFormat }) =>
    invoke<void>("export_note_audio", { noteId, spec }),
  rediarizeNote: (noteId: string) => invoke<void>("rediarize_note", { noteId }),

  summaryPromptsList: () => invoke<SummaryPrompt[]>("summary_prompts_list"),
  summaryPromptsCreate: (name: string, content: string) =>
    invoke<SummaryPrompt>("summary_prompts_create", { name, content }),
  summaryPromptsUpdate: (id: string, name: string, content: string) =>
    invoke<SummaryPrompt>("summary_prompts_update", { id, name, content }),
  summaryPromptsDelete: (id: string) =>
    invoke<void>("summary_prompts_delete", { id }),

  getProviderKey: (provider: TranscribeProvider) =>
    invoke<string | null>("provider_key_get", { provider }),
  setProviderKey: (provider: TranscribeProvider, key: string) =>
    invoke<void>("provider_key_set", { provider, key }),
  testProviderKey: (provider: TranscribeProvider) =>
    invoke<{ ok: boolean; status: number; error: string | null }>("provider_key_test", {
      provider,
    }),
  getTranscribeConfig: () => invoke<TranscribeConfig>("get_transcribe_config"),
  setTranscribeConfig: (config: TranscribeConfig) =>
    invoke<void>("set_transcribe_config", { config }),

  localModels: () =>
    invoke<LocalModelStatus[]>("local_models"),
  localModelDownload: (modelId: string) =>
    invoke<void>("local_model_download", { modelId }),
  localModelDelete: (modelId: string) =>
    invoke<void>("local_model_delete", { modelId }),
  /** False when no download of it is in flight. */
  localModelCancel: (modelId: string) =>
    invoke<boolean>("local_model_cancel", { modelId }),

  diarizeStatus: (engine?: DiarizeEngine) =>
    invoke<DiarizeModelStatus>("diarize_status", { engine }),
  diarizeDownload: (engine?: DiarizeEngine) =>
    invoke<void>("diarize_download", { engine }),
  diarizeDelete: (engine?: DiarizeEngine) =>
    invoke<void>("diarize_delete", { engine }),

  localLlmListModels: (baseUrl: string) =>
    invoke<string[]>("local_llm_list_models", { baseUrl }),

  /** Models the stored Anthropic key can reach, newest first (#183). */
  anthropicListModels: () => invoke<string[]>("anthropic_list_models"),

  /** Copilot's sign-in and CLI (#227). Reads the Keychain and may spawn a
   *  login shell, so call it only while Copilot is the selected provider. */
  copilotStatus: () => invoke<CopilotStatus>("copilot_status"),
  /** Starts GitHub's device flow; the outcome arrives once on `copilot_sign_in`. */
  copilotSignInStart: () => invoke<CopilotDeviceCode>("copilot_sign_in_start"),
  copilotSignInCancel: () => invoke<void>("copilot_sign_in_cancel"),
  copilotSignOut: () => invoke<void>("copilot_sign_out"),
  /** Returns at once; progress and outcome arrive on `copilot_cli_download`. */
  copilotCliDownload: () => invoke<void>("copilot_cli_download"),
  copilotModels: () => invoke<CopilotModel[]>("copilot_models"),

  /** Chat-capable models the stored OpenAI key can reach. */
  openaiListModels: () => invoke<string[]>("openai_list_models"),

  /** Every model the custom endpoint lists (#173). A help for the model field
   *  only: plenty of gateways serve no listing. */
  customListModels: () => invoke<string[]>("custom_list_models"),
  /** The custom endpoint's listing and a completion with `model`, reported
   *  separately. Without a model the completion is skipped. */
  customEndpointTest: (model?: string) =>
    invoke<{ listing: CustomProbe; completion: CustomProbe }>("custom_endpoint_test", {
      model: model || null,
    }),

  // Dimensionality of one real embedding, or the server's own error. The model
  // listing can't answer this (#179): a server can list a model and serve no
  // embeddings route.
  localLlmEmbedProbe: (baseUrl: string, model: string) =>
    invoke<number>("local_llm_embed_probe", { baseUrl, model }),

  recordingStart: (noteId: string) => invoke<void>("recording_start", { noteId }),
  /** Record a detected meeting (#86): into `noteId` while nothing has been
   * recorded into it, else into a new note. Resolves to the note recording. */
  meetingRecord: (noteId: string | null) => invoke<Note>("meeting_record", { noteId }),
  windowNotifications: () => invoke<WindowNotification[]>("window_notifications"),
  /** `action` is the button pressed, or null when it was closed. */
  windowNotificationAnswer: (id: string, action: string | null) =>
    invoke<void>("window_notification_answer", { id, action }),
  recordingStop: () => invoke<void>("recording_stop"),
  // Import an existing audio file into a NEW note and run it through the full
  // transcription pipeline. Language + expected speaker count come from the
  // import config dialog so the note is seeded correctly before the (one-shot)
  // transcription runs. Returns the created note.
  importAudio: (path: string, language: string, expectedSpeakers: number | null) =>
    invoke<Note>("import_audio", { path, language, expectedSpeakers }),
  recordingPause: () => invoke<void>("recording_pause"),
  recordingResume: () => invoke<void>("recording_resume"),
  // `stopping` covers the whole post-stop chain, which holds the single
  // capture slot until it lands on idle (#182) — so it is a third answer to
  // "can a capture start", not a variant of either other one.
  recordingState: () => invoke<"idle" | "recording" | "stopping">("recording_state"),
  // Recording links are held until this frontend hears `recording_status` (#91).
  deepLinksReady: () => invoke<void>("deep_links_ready"),
  summarizeNote: (noteId: string) => invoke<void>("summarize_note", { noteId }),
  // Regenerate a note's title from its content (#90). Resolves to the new title,
  // or null when the model gave back nothing usable — in which case the existing
  // title is deliberately left as it was.
  noteGenerateTitle: (noteId: string, force: boolean) =>
    invoke<string | null>("note_generate_title", { noteId, force }),

  // AI chat over a single Note (issue #46). `chatSend` runs one grounded,
  // streamed completion — the answer arrives via chat_* events, so the
  // resolved promise only carries the conversation id + a truncation flag.
  // `chatHistory` reloads a conversation and reports which one it resolved to.
  //
  // Chat sessions (issue #61): a Note can have multiple conversations. Each call
  // takes an optional `conversationId` — omit it (or pass null) to target the
  // active/most-recent session; opening the tab creates nothing. `chatHistory`
  // returns the resolved `conversationId` so the panel learns which session it's
  // on; `chatSend` returns it too (lazy-creating on the first turn).
  //
  // Chat is pinned to the loaded context (issue #58): the backend derives the
  // tenant from the active workspace (Personal when none), so no call takes a
  // tenant. Retrieval breadth ("note" | "folder" | "all") is persisted on the
  // conversation server-side — `chatSetBreadth` writes it, `chatGetBreadth` reads
  // it back to initialise the Scope chip. `chatSend` carries no scope: it reads
  // the persisted breadth, so the UI can never diverge from it.
  // Every chat command takes a `ChatTarget` and sends it as the `noteId` /
  // `folderId` pair the backend's `ChatTarget::from_ids` parses (#93, #110). The
  // union crosses the boundary rather than a bare nullable id because a null note
  // id no longer identifies a scope on its own: both a folder pane and the
  // library-wide pane have none. An ABSENT id is what selects a note-less scope
  // and an EMPTY string is rejected, so these must be null and never "".
  //
  // `ownerName` is a DISPLAY NAME for the pinned author (#103), used only in the
  // prompt's disclosure line — the pinned *id* lives on the conversation row and
  // is what actually filters. Sent from the roster the client already holds so
  // the turn costs no extra lookup; null when there's no pin or no name for it.
  //
  // `draft` carries a library-wide pane's breadth + authorship pin when no
  // conversation exists yet (#120). A drafting pane deliberately persists nothing
  // until its first turn, so these are the only way settings chosen beforehand
  // reach the row this turn creates — and they are read ONLY on creation, since an
  // existing conversation is already the source of truth for both. Omit them
  // whenever `conversationId` is non-null.
  chatSend: (
    target: ChatTarget,
    conversationId: string | null,
    message: string,
    ownerName: string | null = null,
    draft: {
      breadth: ChatScope | null;
      ownerFilter: string | null;
      clientFilter: string | null;
      speakerFilter: string | null;
    } | null = null,
  ) =>
    invoke<ChatSendResult>("chat_send", {
      ...targetIds(target),
      conversationId,
      message,
      ownerName,
      draftBreadth: draft?.breadth ?? null,
      draftOwnerFilter: draft?.ownerFilter ?? null,
      draftClientFilter: draft?.clientFilter ?? null,
      draftSpeakerFilter: draft?.speakerFilter ?? null,
    }),
  // Stop the turn streaming in a pane (issue #80). A no-op when nothing is in
  // flight, so a stray click can't error. Any text that already streamed is kept;
  // a stop before the first token leaves only the user's message.
  chatCancel: (target: ChatTarget) => invoke<void>("chat_cancel", targetIds(target)),
  chatHistory: (target: ChatTarget, conversationId: string | null = null) =>
    invoke<ChatHistory>("chat_history", { ...targetIds(target), conversationId }),
  // List / create chat sessions for a target (issue #61). Personal reads local
  // SQLite; a workspace reads/creates server-authoritative sessions.
  // `limit`/`offset` window the list, most-recent first (issue #95): `/chat`
  // lists conversations uncapped, so it pages them in as the sidebar scrolls.
  // Omitting `limit` returns everything, which is what the Note header's history
  // popover has always done.
  chatListConversations: (target: ChatTarget, page?: { limit: number; offset: number }) =>
    invoke<ConversationMeta[]>("chat_list_conversations", {
      ...targetIds(target),
      limit: page?.limit ?? null,
      offset: page?.offset ?? null,
    }),
  chatNewConversation: (target: ChatTarget) =>
    invoke<ConversationMeta>("chat_new_conversation", targetIds(target)),
  // Delete / rename a conversation (issue #109). `conversationId` is REQUIRED on
  // both — unlike the read commands, neither falls back to "the active one", so a
  // missing id can't destroy or relabel whatever happens to be newest.
  //
  // In a workspace both go to the server first and abort if it refuses (only the
  // thread's creator, or a workspace owner/admin, may do either). Delete is
  // idempotent, so a retry after a partial failure is safe; rename returns the
  // updated row so the caller doesn't have to re-list to see the new title.
  chatDeleteConversation: (target: ChatTarget, conversationId: string) =>
    invoke<void>("chat_delete_conversation", { ...targetIds(target), conversationId }),
  chatRenameConversation: (target: ChatTarget, conversationId: string, title: string) =>
    invoke<ConversationMeta>("chat_rename_conversation", { ...targetIds(target), conversationId, title }),
  // Persist / read the Scope chip's breadth on a conversation (issue #58/#61).
  // The single source of truth for retrieval breadth.
  chatSetBreadth: (target: ChatTarget, conversationId: string | null, breadth: ChatScope) =>
    invoke<void>("chat_set_breadth", { ...targetIds(target), conversationId, breadth }),
  chatGetBreadth: (target: ChatTarget, conversationId: string | null = null) =>
    invoke<ChatScope>("chat_get_breadth", { ...targetIds(target), conversationId }),
  // Persist / read the conversation's pinned authorship filter (#103) — a user
  // id, or null/"" for off. Workspace-only: the backend rejects a pin in
  // Personal, where every note is the user's own already.
  chatSetOwnerFilter: (target: ChatTarget, conversationId: string | null, owner: string | null) =>
    invoke<void>("chat_set_owner_filter", { ...targetIds(target), conversationId, owner }),
  chatGetOwnerFilter: (target: ChatTarget, conversationId: string | null = null) =>
    invoke<string>("chat_get_owner_filter", { ...targetIds(target), conversationId }),
  // Persist / read the conversation's pinned Client and speaker — null clears.
  // Mirrors `PinKind` in `commands/chat.rs` — change both.
  // Not workspace-only, unlike the authorship pin above: a Personal library has
  // both, and local retrieval applies them.
  //
  // The Client is an id; the speaker is the transcript label itself, since there
  // is no person entity to key on (ADR-0002).
  chatSetPin: (
    target: ChatTarget,
    conversationId: string | null,
    kind: ChatPinKind,
    value: string | null,
  ) => invoke<void>("chat_set_pin", { ...targetIds(target), conversationId, kind, value }),
  chatGetPin: (target: ChatTarget, kind: ChatPinKind, conversationId: string | null = null) =>
    invoke<string>("chat_get_pin", { ...targetIds(target), conversationId, kind }),
  // Workspace turn allowance for the composer meter (issue #69). null in personal
  // context, and on any unavailable/error/unmetered outcome — a meter never
  // errors the pane, so the caller just hides the display when this is null.
  chatUsage: () => invoke<ChatUsage | null>("chat_usage"),
  /** How the workspace's retrieval index looks to search, or null when there's no
   *  information (Personal, an older server, or any failure — the caller keeps its
   *  local guess). See #102: only the server can tell a backfilling index apart
   *  from a genuinely empty library. */
  chatIndexState: () => invoke<ChatIndexState | null>("chat_index_state"),
  // Rebuild a Note's retrieval index — called on Note-view unmount so edits
  // that didn't trigger summarize/diarize still land in search.
  chatReindexNote: (noteId: string) => invoke<void>("chat_reindex_note", { noteId }),
  /** Rebuild the retrieval index for every live note; resolves with how many (#104).
   *  Slow and re-embeds, so it is user-triggered — see `chat_rebuild_index`. */
  chatRebuildIndex: () => invoke<number>("chat_rebuild_index"),
  /** How many notes a rebuild would repair — 0 when the index is current (#122). */
  chatStaleNoteCount: () => invoke<number>("chat_stale_note_count"),
  /** How many notes have no vector under the embedder now in force (#179). */
  chatUnembeddedNoteCount: () => invoke<number>("chat_unembedded_note_count"),
  /** Embed those notes now; returns how many it set out to embed (#179). */
  chatEmbedMissing: () => invoke<number>("chat_embed_missing"),

  permissionsStatus: () => invoke<PermissionsStatus>("permissions_status"),
  notificationsStatus: () => invoke<PermissionStatus>("notifications_status"),
  permissionsRequest: (kind: PermissionKind) => invoke<PermissionsStatus>("permissions_request", { kind }),
  permissionsOpenSettings: (kind: PermissionKind) => invoke<void>("permissions_open_settings", { kind }),

  calendarAccess: () => invoke<PermissionStatus>("calendar_access"),
  calendarUpNext: () => invoke<UpNext>("calendar_up_next"),
  calendarSettings: () => invoke<CalendarSettings>("calendar_settings"),
  calendarSetEnabled: (ids: string[], enabled: boolean) =>
    invoke<void>("calendar_set_enabled", { ids, enabled }),
  /** Offers to take notes in the silenced series `id` again. */
  calendarUnsilence: (id: string) => invoke<void>("calendar_unsilence", { id }),
  /** The meeting's note, made if it has none. */
  calendarOpenNote: ({ keys, startsAt, title }: UpNextMeeting) =>
    invoke<Note>("calendar_open_note", { keys, startsAt, title }),
  /** Whether the note is a meeting's. Doesn't read the calendar. */
  calendarHasMeeting: (noteId: string) => invoke<boolean>("calendar_has_meeting", { noteId }),
  calendarNoteMeeting: (noteId: string) => invoke<NoteMeeting>("calendar_note_meeting", { noteId }),

  /** The policies for notes in `workspaceId` (Personal when empty), and what applies app-wide. */
  orgStatus: (workspaceId = "") => invoke<OrgStatus>("org_status", { workspaceId: workspaceId || null }),
  auditNoteOpened: (noteId: string) => invoke<void>("audit_note_opened", { noteId }),
  auditNoteCopied: (noteId: string) => invoke<void>("audit_note_copied", { noteId }),
  orgAudioNotice: () => invoke<AudioSweep | null>("org_audio_notice"),
  /** Deletes the stored audio `orgId`'s policy covers; returns the file count. */
  orgAudioSweep: (orgId: string) => invoke<number>("org_audio_sweep", { orgId }),
  /** The organisations the signed-in user administers. */
  orgAdminOrgs: () => invoke<AdminOrg[]>("org_admin_orgs"),
  /** Templates and terms of an administered organisation the user is in no
   *  department of, read for editing only. */
  orgAdminContent: (orgId: string) => invoke<AdminContent>("org_admin_content", { orgId }),
  orgTemplateOpen: (orgId: string, clientId: string) =>
    invoke<OrgTemplateDraft>("org_template_open", { orgId, clientId }),
  /** Creates when `clientId` is null; `workspaces` null is every department. */
  orgTemplateSave: (
    orgId: string,
    clientId: string | null,
    name: string,
    content: string,
    workspaces: string[] | null,
  ) => invoke<void>("org_template_save", { orgId, clientId, name, content, workspaces }),
  orgTemplateDelete: (orgId: string, clientId: string) =>
    invoke<void>("org_template_delete", { orgId, clientId }),
  orgVocabularyEdit: (orgId: string, add: string[], remove: string[]) =>
    invoke<void>("org_vocabulary_edit", { orgId, add, remove }),
};

export type PermissionKind = "microphone" | "screen" | "systemAudio" | "notifications" | "calendar";
export type PermissionStatus =
  | "granted"
  | "denied"
  | "restricted"
  | "not_determined"
  // The calendar's only: Humla may add events, which reads nothing.
  | "write_only"
  | "unsupported"
  | "unknown";
export type PermissionsStatus = {
  microphone: PermissionStatus;
  screen: PermissionStatus;
  /** System Audio Recording (macOS 14.2+); "unsupported" on older macOS. */
  systemAudio: PermissionStatus;
  notifications: PermissionStatus;
};

// ── The calendar (#298) ──────────────────────────────────────────────────
// Answered by src-tauri/src/calendar/mod.rs; `calendarVectors.json` pins the
// shape on both sides.
/** One meeting. `keys` are all it goes by, for finding its note. */
export type UpNextMeeting = { keys: string[]; title: string; startsAt: number; endsAt: number };
export type UpNext =
  /** Never let in, or every calendar is switched off. */
  | { state: "off" }
  /** Humla has read the calendar before and can't now. */
  | { state: "blocked"; access: PermissionStatus }
  | { state: "meetings"; meetings: UpNextMeeting[] };
/** What the calendar has now on the meeting a note is for. */
export type NoteMeeting =
  | { state: "found"; meeting: CalendarMeeting }
  /** Which doesn't mean it is deleted: a calendar can drop out and come back. */
  | { state: "missing" }
  | { state: "blocked"; access: PermissionStatus };
export type CalendarMeeting = {
  title: string;
  startsAt: number;
  endsAt: number;
  cancelled: boolean;
  /** The call's, as it can be opened. */
  link: string | null;
  people: Invitee[];
  /** Plain text; empty without one. */
  agenda: string;
};
/** Someone invited, or the organizer. `name` is empty when the invitation has
 *  only their address. */
export type Invitee = { name: string; address: string; organizer: boolean; declined: boolean };
export type CalendarAccount = {
  id: string;
  title: string;
  /** An Exchange account that may have stopped syncing: nothing on it has
   *  changed for two weeks. */
  quiet: boolean;
  calendars: {
    id: string;
    title: string;
    on: boolean;
    /** Why nothing on it can be offered. */
    limit: "managed" | "no_guests" | null;
  }[];
};
export type CalendarSettings = {
  access: PermissionStatus;
  accounts: CalendarAccount[];
  /** The series the user wants no offer for. */
  silenced: { id: string; title: string }[];
};

// ── AI chat (issues #46, #47) ────────────────────────────────────────────
// A message's content is a typed parts array (opencode v2 shape): text parts
// plus, since #47, tool parts recording each executed retrieval call.
export type ChatCitation = { noteId: string; title: string; createdAt: number };
export type ChatPart =
  | { type: "text"; id: string; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      args?: string;
      result?: string;
      citations?: ChatCitation[];
      isError?: boolean;
    };
export type ChatMessageDto = {
  id: string;
  role: "user" | "assistant";
  seq: number;
  parts: ChatPart[];
  createdAt: number;
};
export type ChatSendResult = { conversationId: string; truncated: boolean };
// `chatHistory` result (issue #61): the messages plus the conversation they were
// resolved to. `conversationId` is null when the Note has no session yet.
export type ChatHistory = { conversationId: string | null; messages: ChatMessageDto[] };
// One chat session in the list (issue #61). `title` is resolved server/back-end
// side (stored title, else a date fallback), so it always renders.
export type ConversationMeta = {
  id: string;
  title: string;
  breadth: ChatScope;
  /** The pinned authorship filter's user id, or "" for off (#103). A user id
   *  rather than a flag because a workspace's conversation list is shared: a
   *  boolean would mean different notes to different readers of one thread. */
  ownerFilter: string;
  /** The pinned Client's id, or "" for off. */
  clientFilter: string;
  /** The pinned speaker's transcript label, or "" for off. Already a display
   *  string — there is no id to resolve. */
  speakerFilter: string;
  updatedAt: number;
  messageCount: number;
};
// Retrieval breadth chosen in the Scope popover (issue #47), persisted per
// conversation on the backend (issue #58).
export type ChatScope = "note" | "folder" | "all";
/** Which pin `chatSetPin` / `chatGetPin` act on. Mirrors Rust's `PinKind`. */
export type ChatPinKind = "client" | "speaker";
// Workspace turn allowance for the composer meter (issue #69). Only ever present
// for a metered workspace; personal/unmetered/unavailable resolve to null.
/** The server's view of a workspace's retrieval index (#102). "empty" covers both
 *  never-indexed and mid-backfill; "quarantined" is the indexer's deactivation
 *  grace window. */
export type ChatIndexState = "ready" | "empty" | "quarantined";

export type ChatUsage = { used: number; cap: number; periodEnd: number };

// Streaming events (the #46 wire contract + #47 tool/citation events).
export type ChatTextDeltaEvent = {
  conversationId: string;
  messageId: string;
  blockId: string;
  delta: string;
};
export type ChatDoneEvent = { conversationId: string; messageId: string };
export type ChatErrorEvent = {
  conversationId: string;
  message: string;
  // Machine reason code (issue #76) so the pane can render role-aware BYOK
  // error copy. Empty/absent for the personal loop and unknown errors.
  reason?: string;
  /** The fix is in Settings. */
  settings: boolean;
};
export type ChatToolActivityEvent = {
  conversationId: string;
  messageId: string;
  name: string;
  isError: boolean;
};
export type ChatCitationsEvent = {
  conversationId: string;
  messageId: string;
  citations: ChatCitation[];
};

export function onChatTextDelta(cb: (e: ChatTextDeltaEvent) => void): Promise<UnlistenFn> {
  return listen<ChatTextDeltaEvent>("chat_text_delta", (e) => cb(e.payload));
}
export function onChatToolActivity(cb: (e: ChatToolActivityEvent) => void): Promise<UnlistenFn> {
  return listen<ChatToolActivityEvent>("chat_tool_activity", (e) => cb(e.payload));
}
export function onChatCitations(cb: (e: ChatCitationsEvent) => void): Promise<UnlistenFn> {
  return listen<ChatCitationsEvent>("chat_citations", (e) => cb(e.payload));
}
// Part of the wire contract and emitted by the backend after the assistant
// row is finalised. The Note's ChatPanel drives completion off the chat_send
// promise (it reloads history when the call resolves), so it doesn't subscribe
// here — but the listener is part of the client's event surface for other
// consumers (e.g. a future multi-pane view) and to mirror the cloud contract.
export function onChatDone(cb: (e: ChatDoneEvent) => void): Promise<UnlistenFn> {
  return listen<ChatDoneEvent>("chat_done", (e) => cb(e.payload));
}
export function onChatError(cb: (e: ChatErrorEvent) => void): Promise<UnlistenFn> {
  return listen<ChatErrorEvent>("chat_error", (e) => {
    const { message, settings } = readFailure(e.payload.message);
    cb({ ...e.payload, message, settings: e.payload.settings || settings });
  });
}

export type TranscriptEvent = { noteId: string; text: string };
export type SummaryEvent = { noteId: string; summary: string };
export type StreamDeltaEvent = { noteId: string; delta: string };
export type RecordingPhase = "idle" | "starting" | "recording" | "paused" | "stopping" | "diarizing" | "importing";
export type { SummaryProvider };
// `pending` / `done` ride along on `stopping` only (#182): how many chunk
// transcriptions were still in flight when stop was pressed, and how many of
// those have landed. Both absent in every other phase — the backend skips them
// when unset — so a listener that reads `{noteId, phase}` is unaffected.
// `deferred` rides along on the `stopping` and `diarizing` of a capture that
// ran with "Transcribe manually" on (#146). That stop has no chunks to drain
// and no text to diarize, so it lands on idle in a few hundred milliseconds
// and a progress bar drawn for it appears and vanishes. It carries no
// `pending` / `done` either — nothing was dispatched. Absent for a live
// capture, whose zero-pending stop is a real full bar.
//
// `step` / `index` / `count` name which piece of the post-stop chain is
// running. They ride along on `diarizing`, the phase the whole chain reports
// inside, and are absent on a step-less `diarizing` and on a deferred stop.
// `index` / `count` are present only where the step has real units to count —
// two streams to copy, two streams to diarize — and they are a COUNTER, not a
// fraction: the client renders them as text and leaves the track
// indeterminate. Each is emitted before its unit's work, so a fraction off
// them would run ahead of what has happened.
export type RecordingStatus = {
  noteId: string | null;
  phase: RecordingPhase;
  pending?: number;
  done?: number;
  deferred?: boolean;
  step?: Step;
  index?: number;
  count?: number;
};
// `settings`: the fix is in Settings. `notice`: news rather than a failure.
export type RecordingError = { noteId: string | null; message: string; settings: boolean; notice: boolean };
export type SummaryStatus = { noteId: string; active: boolean };
// A title call is in flight for this note (#90). Brackets the model call only,
// so it never fires for a note the backend declines to title.
export type TitleStatus = { noteId: string; active: boolean };
// A clean pass over this note's transcript (#217). `done`/`total` count model
// calls; the closing event (`active: false`) carries `error` when it failed.
export type CleanStatus = {
  noteId: string;
  active: boolean;
  done: number;
  total: number;
  error: string | null;
};
// A deferred transcription is replaying this note's retained audio (#146).
// Per-note, and never on `recording_status`: a live recording on a different
// note may be in flight at the same time.
// `doneMs` / `totalMs` are **audio position**, not chunks: a replay's chunk
// count isn't known until it ends, while every take's duration is known before
// it starts, and a take that retained both streams is replayed twice. Monotonic
// and clamped to the total on the backend. `take` / `takes` are 1-based, so the
// label and the fraction stay separable and this side does one division. All
// five are absent on the brackets (`active` true/false) and on a run with
// nothing to report.
//
// `step` is which piece of the take's work is running: a take is replayed
// through the provider, then diarized, then written, and none of those later
// steps has a measure of its own — so `doneMs` sitting at the total is not what
// says it has moved on. The position stays on every later step, because it is
// where the next take resumes.
//
// One vocabulary for both chains, so the client maps one type. A stop names
// `saving_audio` where a replay never does (its audio is already on disk); a
// replay names `transcribing` where a stop never does (a live capture
// transcribed as it recorded).
export type Step =
  | "transcribing"
  | "saving_audio"
  | "removing_echo"
  | "diarizing"
  | "writing_playback"
  | "matching_speakers";
export type TranscribeStatus = {
  noteId: string;
  active: boolean;
  step?: Step;
  index?: number;
  count?: number;
  doneMs?: number;
  totalMs?: number;
  take?: number;
  takes?: number;
};
// A (re)diarize pass is running on this note — Re-diarize, or the
// cross-session unify (#187). Per-note, and never on `recording_status`: that
// channel describes the live capture and nothing else, so its `idle` would
// blank a recording running on a different note.
export type DiarizeStatus = { noteId: string; active: boolean };
export type RecordingDiagnostic = {
  noteId: string;
  micFrames: number;
  sysFrames: number;
  chunks: number;
  micPeak: number;
  sysPeak: number;
  // Display name of the input device the mic tap is actually on (#174), so the
  // no-audio warning can name the device it isn't hearing. Null from a sidecar
  // too old to report it, or when CoreAudio can't name the device.
  //
  // Display only. Device names are user-authored and routinely carry a real
  // person's name — this must not be persisted, logged to a shareable file, or
  // synced.
  inputDevice: string | null;
};
// The teammate currently holding a shared note's recording lock.
export type RecordingLockStatus = { holderId: string; holderName: string };

export function onTranscript(cb: (e: TranscriptEvent) => void): Promise<UnlistenFn> {
  return listen<TranscriptEvent>("transcript_appended", (e) => cb(e.payload));
}
export function onTranscriptReplaced(cb: (e: TranscriptEvent) => void): Promise<UnlistenFn> {
  return listen<TranscriptEvent>("transcript_replaced", (e) => cb(e.payload));
}
export function onSummary(cb: (e: SummaryEvent) => void): Promise<UnlistenFn> {
  return listen<SummaryEvent>("summary_ready", (e) => cb(e.payload));
}
export function onSummaryThinkingDelta(cb: (e: StreamDeltaEvent) => void): Promise<UnlistenFn> {
  return listen<StreamDeltaEvent>("summary_thinking_delta", (e) => cb(e.payload));
}
export function onSummaryContentDelta(cb: (e: StreamDeltaEvent) => void): Promise<UnlistenFn> {
  return listen<StreamDeltaEvent>("summary_content_delta", (e) => cb(e.payload));
}
export function onRecordingStatus(cb: (e: RecordingStatus) => void): Promise<UnlistenFn> {
  return listen<RecordingStatus>("recording_status", (e) => cb(e.payload));
}
export function onSummaryStatus(cb: (e: SummaryStatus) => void): Promise<UnlistenFn> {
  return listen<SummaryStatus>("summary_status", (e) => cb(e.payload));
}
export function onTitleStatus(cb: (e: TitleStatus) => void): Promise<UnlistenFn> {
  return listen<TitleStatus>("title_status", (e) => cb(e.payload));
}
export function onCleanStatus(cb: (e: CleanStatus) => void): Promise<UnlistenFn> {
  return listen<CleanStatus>("clean_status", (e) => cb(e.payload));
}
export function onTranscribeStatus(cb: (e: TranscribeStatus) => void): Promise<UnlistenFn> {
  return listen<TranscribeStatus>("transcribe_status", (e) => cb(e.payload));
}
export function onDiarizeStatus(cb: (e: DiarizeStatus) => void): Promise<UnlistenFn> {
  return listen<DiarizeStatus>("diarize_status", (e) => cb(e.payload));
}
export function onRecordingError(cb: (e: RecordingError) => void): Promise<UnlistenFn> {
  return listen<RecordingError>("recording_error", (e) => {
    const { message, settings } = readFailure(e.payload.message);
    cb({ ...e.payload, message, settings: e.payload.settings || settings });
  });
}
/** A recording or import's transcription was moved to this Mac by `source`'s
 *  `local_only`. */
export function onTranscriptionKeptLocal(cb: (e: { noteId: string; source: string }) => void): Promise<UnlistenFn> {
  return listen<{ noteId: string; source: string }>("transcription_kept_local", (e) => cb(e.payload));
}
export type LanguageFallbackEvent = {
  noteId: string;
  language: string;
  /** The configured model's name. */
  from: string;
  /** The model used instead; null when none that supports the language is downloaded. */
  to: string | null;
};
/** A recording or import's language isn't one its local model supports. */
export function onTranscriptionLanguageFallback(cb: (e: LanguageFallbackEvent) => void): Promise<UnlistenFn> {
  return listen<LanguageFallbackEvent>("transcription_language_fallback", (e) => cb(e.payload));
}
export function onRecordingDiagnostic(cb: (e: RecordingDiagnostic) => void): Promise<UnlistenFn> {
  return listen<RecordingDiagnostic>("recording_diagnostic", (e) => cb(e.payload));
}
export function onLocalModelProgress(cb: (e: LocalModelProgress) => void): Promise<UnlistenFn> {
  return listen<LocalModelProgress>("local_model_progress", (e) => cb(e.payload));
}
// Fired when a model download fails or is cancelled on the backend. Progress events alone
// can't express failure, and the invoke promise that started the download may
// belong to a component that has since unmounted — this event is how any
// still-mounted UI learns the download is dead instead of showing a
// forever-progress bar.
export function onLocalModelDownloadError(
  cb: (e: LocalModelDownloadError) => void,
): Promise<UnlistenFn> {
  return listen<LocalModelDownloadError>("local_model_download_error", (e) => cb(e.payload));
}
export function onCopilotSignIn(cb: (e: CopilotSignInEvent) => void): Promise<UnlistenFn> {
  return listen<CopilotSignInEvent>("copilot_sign_in", (e) => cb(e.payload));
}
export function onCopilotCliDownload(cb: (e: CopilotCliDownloadEvent) => void): Promise<UnlistenFn> {
  return listen<CopilotCliDownloadEvent>("copilot_cli_download", (e) => cb(e.payload));
}
export function onDiarizeDownloadProgress(cb: (e: DiarizeDownloadProgress) => void): Promise<UnlistenFn> {
  return listen<DiarizeDownloadProgress>("diarize_download_progress", (e) => cb(e.payload));
}
// "The notes table changed underneath you — refetch." Two emitters: the cloud
// sync worker, after it applies pulled remote changes (only when sync is active
// — cloud feature + signed in + a workspace selected), and any backend write
// the UI never asked for — a menu-bar capture creating its note, the automatic
// titler writing a title (#90).
export function onNotesChanged(cb: () => void): Promise<UnlistenFn> {
  return listen("notes_changed", () => cb());
}

// Notes deleted for good under the UI: past an organisation's retention, or
// withdrawn by their author. Followed by `notes_changed`.
export function onNotesPurged(cb: (ids: string[]) => void): Promise<UnlistenFn> {
  return listen<string[]>("notes_purged", (e) => cb(e.payload));
}

// The tray or the global hotkey fired while the window was on screen. The
// backend deliberately doesn't decide what to do in that case: with a note
// open the hotkey is that note's Record button, which only the frontend knows.
// (With the window hidden the backend runs the headless path and this never
// fires.) See `resolveHotkeyAction` and `src-tauri/src/menubar.rs`.
export function onToggleRecord(cb: () => void): Promise<UnlistenFn> {
  return listen("menubar://toggle-record", () => cb());
}

/** The calendar, Humla's access to it or a calendar's switch changed. */
export function onCalendarChanged(cb: () => void): Promise<UnlistenFn> {
  return listen("calendar_changed", () => cb());
}

/** A recording whose meeting was due to end by now, and that no app says the
 *  end of. */
export type MeetingDueToEnd = { noteId: string; title: string };
/** `null` once there is none any more. */
export function onMeetingDueToEnd(cb: (meeting: MeetingDueToEnd | null) => void): Promise<UnlistenFn> {
  return listen<MeetingDueToEnd | null>("meeting_due_to_end", (e) => cb(e.payload));
}
/** That offer's notification (`STOP_ID` in `calendar/banner.rs`). */
export const DUE_TO_END_ID = "meeting-due-to-end";

/** A notification the window shows, since Humla is the app in front and macOS
 *  may leave out its banner. */
export type WindowNotification = {
  id: string;
  title: string;
  body: string;
  actions: { id: string; title: string }[];
};
/** Every one that is up, each time one comes or goes. */
export function onWindowNotifications(cb: (up: WindowNotification[]) => void): Promise<UnlistenFn> {
  return listen<WindowNotification[]>("window_notifications", (e) => cb(e.payload));
}

// A detected meeting's prompt was accepted with the window on screen (#86).
// Only the window knows which note is open, so it answers through
// `ipc.meetingRecord`. With the window hidden the backend records unasked.
export function onMeetingTakeNotes(cb: () => void): Promise<UnlistenFn> {
  return listen("meeting://take-notes", () => cb());
}

// Coarse sync state from the cloud worker, for the sidebar indicator.
// `signed_out`: the session ended and only signing in again restarts sync.
// `two_factor_required`: the workspace requires two-factor authentication the
// user hasn't set up, so the server refuses everything in it.
export type SyncStatus = "syncing" | "idle" | "error" | "signed_out" | "two_factor_required";
export function onSyncStatus(cb: (s: SyncStatus) => void): Promise<UnlistenFn> {
  return listen<SyncStatus>("sync_status", (e) => cb(e.payload));
}

// A pull preserved local edits as a "(conflict copy)" instead of overwriting
// them. Payload is the note title. The UI toasts it so the user can find the copy.
export function onSyncConflict(cb: (title: string) => void): Promise<UnlistenFn> {
  return listen<string>("sync_conflict", (e) => cb(e.payload));
}
