import { create } from "zustand";
import { t } from "@lingui/core/macro";
import { languageName } from "./languages";
import { ipc, onRecordingDiagnostic, onRecordingError, onTranscriptionKeptLocal, onTranscriptionLanguageFallback, onRecordingStatus, onSummary, onSummaryStatus, onTitleStatus, onCleanStatus, onTranscribeStatus, onDiarizeStatus, onTranscript, onTranscriptReplaced, onNotesChanged, onSyncStatus, onSyncConflict, onLocalModelProgress, onLocalModelDownloadError, onMeetingDueToEnd, onWindowNotifications, type Client, type Folder, type LanguageFallbackEvent, type MeetingDueToEnd, type Note, type RecordingDiagnostic, type RecordingStatus, type Step, type WindowNotification } from "./ipc";
import { onOrgInvitesChanged, useCloudStore } from "./cloud";

type NotesState = {
  notes: Note[];
  folders: Folder[];
  clients: Client[];
  /** Ids of notes holding at least one recording session — the half of a
   *  note's state that its row cannot answer, since a take captured with
   *  **Transcribe manually** on has no text. Both grid views draw the card's
   *  state dot from it. */
  recordedNoteIds: Set<string>;
  /** Whether `refresh` has completed at least once (issue #95).
   *
   *  Without this, `notes.length === 0` means either "the library is empty" or
   *  "the first load hasn't landed yet", and a caller that acts on emptiness —
   *  `/chat` disables its composer and says there's nothing to ask about — would
   *  make that claim for a frame on every launch. */
  loaded: boolean;
  refresh: () => Promise<void>;
  refreshFolders: () => Promise<void>;
  refreshClients: () => Promise<void>;
  refreshRecorded: () => Promise<void>;
  upsertLocal: (note: Note) => void;
  upsertFolder: (folder: Folder) => void;
  removeFolder: (id: string) => void;
  upsertClient: (client: Client) => void;
  removeClient: (id: string) => void;
  appendTranscript: (id: string, text: string) => void;
  replaceTranscript: (id: string, text: string) => void;
  setSummary: (id: string, summary: string) => void;
  removeLocal: (id: string) => void;
};

export const useNotesStore = create<NotesState>((set) => ({
  notes: [],
  folders: [],
  clients: [],
  recordedNoteIds: new Set(),
  loaded: false,
  refresh: async () => {
    const [notes, folders, clients] = await Promise.all([
      ipc.listNotes(),
      ipc.listFolders(),
      ipc.listClients(),
    ]);
    set({ notes, folders, clients, loaded: true });
    void useNotesStore.getState().refreshRecorded();
  },
  refreshFolders: async () => {
    const folders = await ipc.listFolders();
    set({ folders });
  },
  refreshClients: async () => {
    const clients = await ipc.listClients();
    set({ clients });
  },
  refreshRecorded: async () => {
    try {
      set({ recordedNoteIds: new Set(await ipc.notesWithRecordings()) });
    } catch (e) {
      // A card reading one rung low is not worth a toast, but it is worth a
      // line: the sweep failing is the only way this set goes stale.
      console.error("notes_with_recordings failed", e);
    }
  },
  upsertFolder: (folder) =>
    set((s) => {
      const idx = s.folders.findIndex((f) => f.id === folder.id);
      if (idx === -1) return { folders: [...s.folders, folder] };
      const next = s.folders.slice();
      next[idx] = folder;
      return { folders: next };
    }),
  removeFolder: (id) =>
    set((s) => ({
      folders: s.folders.filter((f) => f.id !== id),
      // Notes in the deleted folder fall back to root.
      notes: s.notes.map((n) => (n.folder_id === id ? { ...n, folder_id: null } : n)),
    })),
  upsertClient: (client) =>
    set((s) => {
      const idx = s.clients.findIndex((c) => c.id === client.id);
      if (idx === -1) return { clients: [...s.clients, client] };
      const next = s.clients.slice();
      next[idx] = client;
      return { clients: next };
    }),
  removeClient: (id) =>
    set((s) => ({
      clients: s.clients.filter((c) => c.id !== id),
      // Notes tagged with the deleted client fall back to untagged.
      notes: s.notes.map((n) => (n.client_id === id ? { ...n, client_id: null } : n)),
    })),
  upsertLocal: (note) =>
    set((s) => {
      const idx = s.notes.findIndex((n) => n.id === note.id);
      if (idx === -1) return { notes: [note, ...s.notes] };
      const next = s.notes.slice();
      next[idx] = note;
      return { notes: next };
    }),
  appendTranscript: (id, text) =>
    set((s) => ({
      notes: s.notes.map((n) =>
        n.id === id ? { ...n, transcript: (n.transcript ? n.transcript + " " : "") + text } : n
      ),
    })),
  replaceTranscript: (id, text) =>
    set((s) => ({
      notes: s.notes.map((n) => (n.id === id ? { ...n, transcript: text } : n)),
    })),
  setSummary: (id, summary) =>
    set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, summary } : n)) })),
  removeLocal: (id) => set((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),
}));

export type Flash = { id: number; message: string };

/** What an error toast is about, which is what its heading says (`Toaster`).
 *  Omitted means "recording" — the channel the backend's own errors arrive on. */
export type ErrorKind = "recording" | "summary" | "title" | "export" | "webhook";

/** An error toast. `sticky` skips the auto-dismiss timer, for failures that
 *  block the user's next action (e.g. Record refused because setup is
 *  incomplete), where vanishing after a few seconds reads as "the button did
 *  nothing". `settings` offers a way into Settings, for an error fixed there. */
export type AppError = {
  noteId: string | null;
  message: string;
  kind?: ErrorKind;
  sticky?: boolean;
  settings?: boolean;
  notice?: boolean;
};

/**
 * How far a deferred transcription's replay has got (#146), as `transcribe_status`
 * reports it: which step of the take is running and its discrete position,
 * audio position over the whole run, and the 1-based take counter.
 * Every field is optional — the brackets around a run carry none of them, and a
 * run with nothing to report is exactly as active as one mid-way.
 */
export type ReplayMeasure = {
  step?: Step;
  index?: number;
  count?: number;
  doneMs?: number;
  totalMs?: number;
  take?: number;
  takes?: number;
};

/** A replay in flight. `startedAt` is what picks one when two notes replay at
    once — the compact indicator has a single slot. */
export type ReplayRun = ReplayMeasure & { startedAt: number };

export type RecordingState = {
  status: RecordingStatus;
  setStatus: (s: RecordingStatus) => void;
  // Per-note "summary in flight" flags. Lives separately from `status` so
  // summarising note B can't blank the recording state of note A — those
  // are independent lifecycles. Keyed by noteId; absent or false means no
  // summary running for that note.
  summarizing: Record<string, boolean>;
  setSummarizing: (noteId: string, active: boolean) => void;
  // Notes with a title call in flight (#90). Both the automatic path and the
  // ⋯ menu's regenerate land here, so the Note view has one thing to read
  // rather than a store flag and a local state that can disagree.
  titling: Record<string, boolean>;
  setTitling: (noteId: string, active: boolean) => void;
  // Notes with a clean pass running (#217), with its progress in model calls,
  // and the reason the last pass on a note failed. A finished pass bumps
  // `cleanedAt`, which the open note watches to re-read its timeline.
  cleaning: Record<string, { done: number; total: number }>;
  cleanErrors: Record<string, string>;
  cleanedAt: Record<string, number>;
  setCleaning: (noteId: string, status: { active: boolean; done: number; total: number; error: string | null }) => void;
  // A clean request that returned with its note still marked as cleaning and
  // no closing event: nothing was written, so no timeline re-read.
  settleCleanRequest: (noteId: string, error: string | null) => void;
  // Notes with a deferred transcription replaying (#146). Its own map, not the
  // recording `status`: the replay is per-note background work that may run
  // while a *different* note records, so putting it on the shared channel
  // would blank that recording's bar — the same failure the per-note summary
  // channel exists to prevent.
  transcribing: Record<string, ReplayRun>;
  setTranscribing: (noteId: string, active: boolean, measure?: ReplayMeasure) => void;
  // Notes with a (re)diarize pass running — Re-diarize or the cross-session
  // unify (#187). Its own map for the same reason: the user can press it on any
  // note while a *different* one records, and `status` describes that live
  // capture alone.
  diarizing: Record<string, boolean>;
  setDiarizing: (noteId: string, active: boolean) => void;
  errors: (AppError & { id: number })[];
  pushError: (e: AppError) => void;
  dismissError: (id: number) => void;
  flashes: Flash[];
  pushFlash: (message: string) => void;
  dismissFlash: (id: number) => void;
  /** The recording whose meeting was due to end by now, until the user has
   *  answered. */
  dueToEnd: MeetingDueToEnd | null;
  setDueToEnd: (meeting: MeetingDueToEnd | null) => void;
  /** The notifications up in the window. */
  notifications: WindowNotification[];
  diag: RecordingDiagnostic | null;
  setDiag: (d: RecordingDiagnostic | null) => void;
  // Live audio-level (peak) for the meter in the recording bar. Fed off the
  // sidecar heartbeat (every ~2s) and decayed toward zero between beats by the
  // bar itself so it reads as a meter, not a stutter. 0..~1.
  micLevel: number;
  sysLevel: number;
  setLevels: (mic: number, sys: number) => void;
  // No-audio safety net. Tracks, per recording, whether real mic audio has ever
  // arrived and how long the recording has been actively capturing (pauses
  // excluded), so the bar can warn after ~10s of silence. Reset when a
  // recording starts; `micHeard` latches true the moment audio arrives.
  micHeard: boolean;
  // Wall-clock ms when the current *active* (non-paused) capture segment began,
  // or null while paused/idle. Total active time = activeAccumMs + (now - activeSince).
  activeSince: number | null;
  activeAccumMs: number;
  // Called from the status listener on every recording phase transition: reset
  // on start, bank the clock on pause, restart it on resume, freeze it through
  // the stop, clear on idle. It is the capture's clock, not any one component's
  // — the bar in the note view and the compact pill in `Layout` are mounted and
  // unmounted independently and must read the same time.
  syncAudioWatch: (phase: RecordingStatus["phase"], noteId: string | null) => void;
};

let errorIdSeq = 0;
let flashIdSeq = 0;

export const useRecordingStore = create<RecordingState>((set, get) => ({
  status: { noteId: null, phase: "idle" },
  setStatus: (status) => set({ status }),
  summarizing: {},
  setSummarizing: (noteId, active) =>
    set((s) => {
      const next = { ...s.summarizing };
      if (active) next[noteId] = true;
      else delete next[noteId];
      return { summarizing: next };
    }),
  titling: {},
  setTitling: (noteId, active) =>
    set((s) => {
      const next = { ...s.titling };
      if (active) next[noteId] = true;
      else delete next[noteId];
      return { titling: next };
    }),
  cleaning: {},
  cleanErrors: {},
  cleanedAt: {},
  setCleaning: (noteId, { active, done, total, error }) =>
    set((s) => {
      const cleaning = { ...s.cleaning };
      const cleanErrors = { ...s.cleanErrors };
      if (active) {
        cleaning[noteId] = { done, total };
        delete cleanErrors[noteId];
        return { cleaning, cleanErrors };
      }
      delete cleaning[noteId];
      if (error) cleanErrors[noteId] = error;
      return { cleaning, cleanErrors, cleanedAt: { ...s.cleanedAt, [noteId]: Date.now() } };
    }),
  settleCleanRequest: (noteId, error) =>
    set((s) => {
      if (!s.cleaning[noteId]) return {};
      const cleaning = { ...s.cleaning };
      delete cleaning[noteId];
      return { cleaning, cleanErrors: error ? { ...s.cleanErrors, [noteId]: error } : s.cleanErrors };
    }),
  transcribing: {},
  setTranscribing: (noteId, active, measure) =>
    set((s) => {
      const next = { ...s.transcribing };
      if (active) {
        const prev = next[noteId];
        const startedAt = prev?.startedAt ?? Date.now();
        // A measure naming a step REPLACES the run's measure; a bracket, which
        // names none, leaves it alone. A progress event omits what doesn't
        // apply to the step it names, so merging forward would leave the
        // previous step's "1/2" beside a step that counts nothing.
        next[noteId] = measure?.step
          ? { startedAt, ...measure }
          : { ...prev, startedAt, ...measure };
      } else delete next[noteId];
      return { transcribing: next };
    }),
  diarizing: {},
  setDiarizing: (noteId, active) =>
    set((s) => {
      const next = { ...s.diarizing };
      if (active) next[noteId] = true;
      else delete next[noteId];
      return { diarizing: next };
    }),
  errors: [],
  pushError: (e) => {
    // Dedupe: if the most recent error has the same message and noteId,
    // drop this one. Sidecars sometimes emit dozens of identical write
    // errors in a tight loop — surfacing each as its own toast is noise.
    const recent = get().errors[get().errors.length - 1];
    if (recent && recent.message === e.message && recent.noteId === e.noteId) {
      return;
    }
    const id = ++errorIdSeq;
    set((s) => ({ errors: [...s.errors, { id, ...e }] }));
    if (!e.sticky) {
      window.setTimeout(() => set((s) => ({ errors: s.errors.filter((x) => x.id !== id) })), 8000);
    }
  },
  dismissError: (id) => set((s) => ({ errors: s.errors.filter((x) => x.id !== id) })),
  flashes: [],
  pushFlash: (message) => {
    const id = ++flashIdSeq;
    set((s) => ({ flashes: [...s.flashes, { id, message }] }));
    // Auto-dismiss faster than errors — flashes are positive
    // confirmations, no action needed from the user.
    window.setTimeout(
      () => set((s) => ({ flashes: s.flashes.filter((x) => x.id !== id) })),
      2500,
    );
  },
  dismissFlash: (id) => set((s) => ({ flashes: s.flashes.filter((x) => x.id !== id) })),
  dueToEnd: null,
  setDueToEnd: (dueToEnd) => set({ dueToEnd }),
  notifications: [],
  diag: null,
  setDiag: (d) => set({ diag: d }),
  micLevel: 0,
  sysLevel: 0,
  setLevels: (mic, sys) => set({ micLevel: mic, sysLevel: sys }),
  micHeard: false,
  activeSince: null,
  activeAccumMs: 0,
  syncAudioWatch: (phase, noteId) =>
    set((s) => {
      const now = Date.now();
      switch (phase) {
        case "starting":
        case "recording": {
          // A brand-new recording (different note, or coming from a
          // non-capturing phase) resets the whole safety-net state. A
          // recording→recording repeat (heartbeat-driven re-renders don't call
          // this, but a resume does via "recording") must NOT reset — only
          // (re)start the active clock.
          const isNewRecording =
            s.status.noteId !== noteId || (s.status.phase !== "recording" && s.status.phase !== "paused");
          if (isNewRecording) {
            return { micHeard: false, activeAccumMs: 0, activeSince: now, micLevel: 0, sysLevel: 0 };
          }
          // Resume: bank nothing extra, just restart the active clock if it was
          // stopped (paused). If already ticking, leave it.
          return s.activeSince === null ? { activeSince: now } : {};
        }
        case "paused": {
          // Freeze the active clock: bank the elapsed segment, stop counting.
          if (s.activeSince === null) return {};
          return { activeAccumMs: s.activeAccumMs + (now - s.activeSince), activeSince: null };
        }
        case "stopping":
        case "diarizing": {
          // The meter and the watch are over, but the recording's length is
          // final rather than gone: the bar keeps showing it through the stop
          // (#182), so bank the last segment and freeze the clock.
          const banked =
            s.activeSince === null ? s.activeAccumMs : s.activeAccumMs + (now - s.activeSince);
          return { micHeard: false, activeSince: null, activeAccumMs: banked, micLevel: 0, sysLevel: 0 };
        }
        default: {
          // idle / importing — nothing may linger into the next session.
          return { micHeard: false, activeSince: null, activeAccumMs: 0, micLevel: 0, sysLevel: 0 };
        }
      }
    }),
}));

// Global model-download slice (WP-E). The wizard's Transcription step tracks
// download progress only while mounted; the sidebar nag chip and the "You're
// all set" recap need it AFTER the user skips out mid-download. This tiny
// store is fed by a single `local_model_progress` listener registered in
// bindBackendListeners() so the chip can show "Downloading — NN%" and clear
// itself (re-evaluating pipelineReady) the instant the download completes.
type WhisperDownload = { modelId: string; received: number; total: number | null };
type WhisperDownloadError = { modelId: string; message: string };
type DownloadState = {
  // The in-flight whisper model download, or null when nothing is downloading.
  active: WhisperDownload | null;
  // Terminal failure of the last download. Persisted here (not in component
  // state) so a surface the user navigated away from can still show the
  // outcome; cleared when a new download makes progress.
  error: WhisperDownloadError | null;
  setProgress: (d: WhisperDownload) => void;
  clear: () => void;
  fail: (e: WhisperDownloadError) => void;
};
export const useDownloadStore = create<DownloadState>((set) => ({
  active: null,
  error: null,
  setProgress: (d) => set({ active: d, error: null }),
  clear: () => set({ active: null, error: null }),
  fail: (e) => set({ active: null, error: e }),
}));

// Peak above which we consider the mic to be genuinely hearing something (not
// noise-floor / silence). Matches the existing active-dot threshold in the bar.
const MIC_AUDIBLE_PEAK = 0.001;

let listenersBound = false;
// The note id of the in-flight recording, captured so we can upload its audio
// once it finishes (the idle status itself doesn't carry the note id).
let recordingNoteId: string | null = null;
// The note id of an in-flight *import* (distinct from a live recording), so that
// when it finishes we can tell the user if the file yielded no transcript.
let importingNoteId: string | null = null;
export function keptLocalMessage(source: string): string {
  return source
    ? t`Transcription stays on this Mac for ${source}.`
    : t`Transcription stays on this Mac for your organisation.`;
}

export function languageFallbackMessage(e: LanguageFallbackEvent): string {
  const { from, to } = e;
  if (e.language === "auto") {
    return to
      ? t`${from} doesn't detect languages, so ${to} transcribes this note.`
      : t`${from} doesn't detect languages. Download a multilingual model in Settings → Transcription.`;
  }
  const language = languageName(e.language);
  return to
    ? t`${from} doesn't support ${language}, so ${to} transcribes this note.`
    : t`${from} doesn't support ${language}. Download a model that does in Settings → Transcription.`;
}

export function bindBackendListeners() {
  if (listenersBound) return;
  listenersBound = true;
  // Re-check cloud status when the window regains focus — picks up subscription
  // changes after the user completes Stripe checkout/portal in their browser.
  window.addEventListener("focus", () => {
    void useCloudStore.getState().refresh();
  });
  onTranscript(({ noteId, text }) => useNotesStore.getState().appendTranscript(noteId, text));
  onTranscriptReplaced(({ noteId, text }) => useNotesStore.getState().replaceTranscript(noteId, text));
  onSummary(({ noteId, summary }) => useNotesStore.getState().setSummary(noteId, summary));
  onRecordingStatus((s) => {
    // Update the audio-warning bookkeeping BEFORE setStatus — syncAudioWatch
    // compares against the *previous* status to tell a new recording apart from
    // a resume.
    useRecordingStore.getState().syncAudioWatch(s.phase, s.noteId);
    useRecordingStore.getState().setStatus(s);
    if (s.phase === "idle") {
      useRecordingStore.getState().setDiag(null);
      // A take that landed is a note that is now recorded, and the grid views
      // may be the ones on screen — the tray and the compact indicator both
      // stop a capture from outside a note.
      void useNotesStore.getState().refreshRecorded();
      // A recording just finished — if it was a shared (workspace) note, upload
      // its audio for teammates. The command waits for the post-stop pipeline to
      // write playback.wav, so fire-and-forget here.
      if (recordingNoteId) {
        const id = recordingNoteId;
        recordingNoteId = null;
        const note = useNotesStore.getState().notes.find((n) => n.id === id);
        if (note?.workspace_id) {
          // notes.audio keeps the latest take playable for old clients;
          // uploadNoteSessions pushes every take's per-session assets (#16).
          void ipc.uploadNoteAudio(id);
          void ipc.uploadNoteSessions(id);
        }
      }
      // An import just finished. The transcript is written (via
      // transcript_replaced) before this idle event, so if it's still empty the
      // file had no detectable speech — say so instead of leaving a blank note
      // with no feedback.
      if (importingNoteId) {
        const id = importingNoteId;
        importingNoteId = null;
        const note = useNotesStore.getState().notes.find((n) => n.id === id);
        if (note && !note.transcript.trim()) {
          useRecordingStore
            .getState()
            .pushFlash(t`No speech detected in the imported file.`);
        }
      }
    } else if (s.phase === "importing") {
      if (s.noteId) importingNoteId = s.noteId;
    } else if (s.noteId) {
      recordingNoteId = s.noteId; // an active recording — remember which note
    }
  })
    .then(() => ipc.deepLinksReady())
    .catch((e) => console.warn("recording links not released", e));
  onTitleStatus(({ noteId, active }) => {
    useRecordingStore.getState().setTitling(noteId, active);
  });
  onCleanStatus(({ noteId, ...status }) => {
    useRecordingStore.getState().setCleaning(noteId, status);
  });
  onSummaryStatus(({ noteId, active }) => {
    useRecordingStore.getState().setSummarizing(noteId, active);
  });
  // The rest, not four named fields: a bracket omits every measure, and
  // spreading explicit `undefined`s over the run would erase what the last
  // progress event reported.
  onTranscribeStatus(({ noteId, active, ...measure }) => {
    useRecordingStore.getState().setTranscribing(noteId, active, measure);
    if (!active) void useNotesStore.getState().refreshRecorded();
  });
  onDiarizeStatus(({ noteId, active }) => {
    useRecordingStore.getState().setDiarizing(noteId, active);
  });
  onRecordingError(({ noteId, message, settings, notice }) =>
    useRecordingStore.getState().pushError({ noteId, message, settings, notice }),
  );
  void onMeetingDueToEnd((meeting) => useRecordingStore.getState().setDueToEnd(meeting));
  // One can be up before the window listens. An event is newer than the answer.
  let isTold = false;
  void onWindowNotifications((notifications) => {
    isTold = true;
    useRecordingStore.setState({ notifications });
  })
    .then(ipc.windowNotifications)
    .then((notifications) => {
      if (!isTold) useRecordingStore.setState({ notifications });
    });
  onTranscriptionKeptLocal(({ source }) => useRecordingStore.getState().pushFlash(keptLocalMessage(source)));
  onTranscriptionLanguageFallback((e) => useRecordingStore.getState().pushFlash(languageFallbackMessage(e)));
  onRecordingDiagnostic((d) => {
    const st = useRecordingStore.getState();
    st.setDiag(d);
    // Feed the level meter (the bar decays these toward 0 between heartbeats).
    st.setLevels(d.micPeak, d.sysPeak);
    // Latch "mic heard" the instant real audio arrives — clears any pending or
    // shown no-audio warning for the rest of this recording.
    if (!st.micHeard && d.micPeak > MIC_AUDIBLE_PEAK) {
      useRecordingStore.setState({ micHeard: true });
    }
  });
  // Cloud sync applied remote changes → refetch notes + folders.
  onNotesChanged(() => useNotesStore.getState().refresh());
  // Live sync state → sidebar indicator. Also refresh the per-note pending set,
  // since a syncing→idle transition brackets the outbox drain.
  onSyncStatus((s) => {
    useCloudStore.getState().setSyncStatus(s);
    void useCloudStore.getState().refreshPending();
    // Both are the account's state changing under the UI: the status says how.
    if (s === "signed_out" || s === "two_factor_required") void useCloudStore.getState().refresh();
  });
  void onOrgInvitesChanged().catch(() => {});
  // A sync conflict preserved local edits as a copy → tell the user where it went.
  onSyncConflict((title) =>
    useRecordingStore.getState().pushError({
      noteId: null,
      message: t({
        message: `"${title}" changed on the server — your unsynced edits were saved as a "(conflict copy)" note.`,
        comment: "\"(conflict copy)\" is the suffix on the copy's title, which stays in English",
      }),
    }),
  );
  // Global whisper-download tracking (WP-E). Feeds the sidebar nag chip + the
  // "You're all set" recap so a model download that finishes AFTER the user
  // leaves the wizard still clears the nag. On the final event (received >=
  // total) we clear the slice, which re-evaluates pipelineReady everywhere.
  onLocalModelProgress(({ modelId, received, total }) => {
    if (total !== null && received >= total) {
      useDownloadStore.getState().clear();
    } else {
      useDownloadStore.getState().setProgress({ modelId, received, total });
    }
  });
  // Failure counterpart: fail the slice (the nag chip must not show a live
  // download that's dead; the wizard's inline error reads the message from
  // here) and tell the user — the invoke promise that could have reported
  // this may belong to an unmounted page.
  onLocalModelDownloadError(({ modelId, message, cancelled }) => {
    if (cancelled) {
      useDownloadStore.getState().clear();
      return;
    }
    useDownloadStore.getState().fail({ modelId, message });
    useRecordingStore.getState().pushError({
      noteId: null,
      message: t`Transcription model download failed: ${message}`,
    });
  });
  // "Added to a workspace" notification. Watch the cloud status for workspaces
  // that newly appear and that you didn't create (role !== owner) — i.e. an
  // admin added you — and flash it, since otherwise it's silent.
  let knownWorkspaceIds: Set<string> | null = null;
  let knownUserId: string | null = null;
  useCloudStore.subscribe((s) => {
    if (!s.ready) return;
    const uid = s.status.user?.id ?? null;
    const ids = new Set(s.status.workspaces.map((w) => w.id));
    // Re-baseline (no flash) on the first snapshot AND whenever the signed-in
    // user changes (login / logout / account switch) — otherwise the next
    // session's workspaces would all spuriously flash "Added to…".
    if (knownWorkspaceIds === null || uid !== knownUserId) {
      knownUserId = uid;
      knownWorkspaceIds = ids;
      return;
    }
    for (const w of s.status.workspaces) {
      if (!knownWorkspaceIds.has(w.id) && w.role !== "owner") {
        useRecordingStore.getState().pushFlash(t`Added to "${w.name}"`);
      }
    }
    knownWorkspaceIds = ids;
  });
}
