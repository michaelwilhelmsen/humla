import { Link, useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { i18n } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Building2,
  Calendar,
  CircleCheck,
  Eye,
  History,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Circle,
  Cloud,
  Copy,
  FileText,
  Folder,
  Languages,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Pencil,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { deletedAfter, redateBounds, useNoteOrgPolicy } from "../lib/orgPolicy";
import { recordsOpens, reportCopied, reportOpened } from "../lib/audit";
import { ipc, onNotesPurged, onSummaryThinkingDelta, onSummaryContentDelta, type CleanEdit, type CleanItem, type CleanRequest, type CleanView, type Note as TNote, type NoteRevision, type NoteSession, type SummaryPrompt, type TimelineEntry } from "../lib/ipc";
import { convertFileSrc } from "@tauri-apps/api/core";
import { CUSTOM_LABEL, LOCAL_LABEL, SUMMARY_CAPABLE, type SummaryProvider } from "../lib/providers";
import { useLiveSetting, writeSetting } from "../lib/settingsBus";
import { escapeHtml } from "../lib/escapeHtml";
import {
  cleanPercent,
  cleanViewText,
  hasParagraphs,
  hasStaleTake,
  parseTranscriptView,
  pendingLineWidths,
  startsRun,
  type TranscriptView,
} from "../lib/cleanView";
import { Segmented } from "./settings/components/Segmented";
import { useDownloadStore, useNotesStore, useRecordingStore } from "../lib/store";
import { failure } from "../lib/commandError";
import { computeSetupStatus } from "../lib/setupStatus";
import { useOwnerName, useCloudStore } from "../lib/cloud";
import { billingCta, planIsLive } from "../lib/billing";
import { extractSpeakerLabels, renameSpeakerInTranscript } from "../lib/speakers";
import { NEMOTRON_MAX_SPEAKERS } from "../lib/diarizeEngine";
import { SPEAKER_COUNT_OPTIONS, speakerCountLabel } from "../lib/speakerCount";
import { htmlToText } from "../lib/noteList";
import { formatDateChip, monthGrid, toTimeInput, withTime } from "../lib/noteDate";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/Popover";
import { shouldAdoptRemoteBody, shouldAdoptRemoteTitle, shouldRequestTitleForBody } from "../lib/noteSync";
import { SpeakerLabels, speakerColorMap } from "../components/SpeakerLabels";
import { PlayerBar, RecordingSelect } from "../components/PlayerBar";
import { ProgressTrack } from "../components/ui/ProgressTrack";
import { resumePlaybackVolume } from "../lib/playbackVolume";
import {
  formatDuration,
  groupTimeline,
  needsSessionPull,
  resolveActivePill,
  formatSessionCaption,
  sessionTitle,
  type TimelineGroup,
} from "../lib/sessions";
import { RecordingBar } from "../components/RecordingBar";
import { NewWorkspaceModal } from "../components/NewWorkspaceModal";
import { ChatPanel, type ChatSessionControls } from "../components/ChatPanel";
import { SelectablePopover } from "../components/SelectablePopover";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/Menu";
import { ChatHistoryControls } from "../components/ChatHistoryControls";
import { targetKey, type ChatTarget } from "../lib/chatTarget";
import type { LayoutOutletContext } from "../components/Layout";
import { SkeletonLines } from "../components/Skeleton";
import { NoteEditor } from "../components/Editor";
import { ContextMenu, ContextMenuItem } from "../components/ContextMenu";
import { ExportModal } from "./ExportModal";
import { SendToWebhookModal } from "./SendToWebhookModal";
import { SaveAudioModal } from "./SaveAudioModal";
import { useWebhookSends } from "../lib/webhook";
import { SUMMARY_PRESETS, presetLabel } from "../lib/presets";
import { templateOptions, useOrgContentVersion, useOrgs } from "../lib/orgContent";
import { LANGUAGES, languageOptionLabel, useLanguagesByName } from "../lib/languages";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import { useSpeakerSuggestions } from "../lib/useSpeakerSuggestions";
import { readInvited, useHasMeeting } from "../lib/noteMeeting";
import { MeetingDetails } from "../components/MeetingDetails";
import {
  notesWithSpeaker,
  renameOutcomeMessage,
  renameSpeakerAcrossNotes,
} from "../lib/crossNoteRename";
import { cn } from "../lib/cn";
import { intlLocale, optionLabel, type OptionLabel } from "../lib/locale";
import { NoteAccessPicker } from "../components/NoteAccess";
import {
  PANEL_FLOOR,
  PANEL_MAX,
  PANEL_MIN,
  readPanelOpen,
  readPanelWidth,
  writePanelOpen,
  writePanelWidth,
} from "../lib/notePanel";
import { FindBar } from "../components/FindBar";
import { FindRowContext, useFindRow, useNoteFind } from "../lib/useNoteFind";
import { readableSummary, type SnippetField } from "../lib/noteSearch";
import type { FindData, FindText } from "../lib/findInNote";
import { backLink } from "../lib/noteListParams";

// Memoized Markdown renderer. ReactMarkdown's parse step is O(N) over
// the source string and we paint summaries that can hit 10K+ chars on
// long meetings; without memoization, every parent re-render (each
// body keystroke, each summary delta, each recording tick) re-parses
// the same string. Wrapping in memo + a stable `source` prop turns
// that into a single parse per actual content change.
const Markdown = memo(function Markdown({ source }: { source: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]}>{source}</ReactMarkdown>;
});

/** Kick off a summary, surfacing any failure as a toast.
 *
 * Both entry points — the app bar's Summarize and the Summary panel's
 * regenerate — must go through this. An uncaught rejection here is an
 * unhandled promise: the spinner just stops, leaving no summary and no reason
 * why. That's exactly how a VPN dropping the OpenAI connection presented.
 *
 * `onFailure` lets the caller that owns the live-stream state drop a partial
 * response; see `clearSummaryStream` in `Note`.
 */
async function runSummarize(noteId: string, onFailure?: () => void) {
  try {
    await ipc.summarizeNote(noteId);
  } catch (e) {
    onFailure?.();
    useRecordingStore.getState().pushError({ noteId, ...failure(e), kind: "summary" });
  }
}

/** Where a failed autosave goes. Nothing awaits one — the debounce timer and
 *  the unmount both fire and forget — so it is logged rather than left as an
 *  unhandled rejection. */
function warnSaveFailed(e: unknown) {
  console.warn("[note] save failed:", e);
}

/** Kick off a transcription run (#146), surfacing failures as a toast.
 *
 * `"pending"` finishes what a "Transcribe manually" capture left waiting;
 * `"all"` re-runs every take that still has its audio, replacing text the note
 * already had. Both go through here so neither can become an unhandled
 * rejection — the command refuses outright while the note is recording, and a
 * silent rejection there would look like a button that did nothing.
 *
 * Nothing local to track: the backend brackets the whole replay with
 * `transcribe_status`, and both buttons read that.
 */
async function runTranscribe(noteId: string, scope: "pending" | "all") {
  try {
    await ipc.transcribeNote(noteId, scope);
  } catch (e) {
    useRecordingStore.getState().pushError({ noteId, ...failure(e) });
  }
  // No session-asset push here, deliberately: the run rewrites each take's
  // `timeline.jsonl`, and `transcribe_takes` pushes them itself. Doing it from
  // the view would leave every other caller of the command (the menu bar, a
  // future surface) silently skipping it.
}

/** The body column's floor beside the context panel.
 *
 * `BODY_MIN` is measured, not chosen: the note toolbar's irreducible width is
 * the traffic-light gutter a collapsed sidebar spends (116px) plus a chevron,
 * three icon-only action buttons and two icon buttons — 391px in the warm
 * theme once every label has dropped (see `NoteToolbar`'s degradation steps,
 * and `scripts/measure-toolbar.js` for how to re-measure). 420 clears that with
 * ~30px spare for a future theme's wider controls. */
const BODY_MIN = 420;

/** How long the body has to sit still before #90's typed-note titler fires.
 *
 * Long enough that it reads as "the user stopped writing", not "the user paused
 * to think" — this spends a model call, and the note has the rest of its life to
 * get a title. */
const TITLE_BODY_SETTLE_MS = 10_000;

// Notes (keyed with their clean coverage) whose missing Clean has been asked
// for this app session (#217). One automatic attempt per state: a pass that
// failed for a reason that holds (no model, a governed note) shows that
// reason rather than being retried on every render.
const autoCleanTried = new Set<string>();

/** Ask for a clean pass (#217), shown as running from the moment it's asked
 *  for rather than from the backend's first progress event. */
function requestClean(noteId: string, request: CleanRequest) {
  const { setCleaning, settleCleanRequest } = useRecordingStore.getState();
  setCleaning(noteId, { active: true, done: 0, total: 0, error: null });
  // The pass's closing `clean_status` normally ends this first.
  ipc.cleanNote(noteId, request).then(
    () => settleCleanRequest(noteId, null),
    (e: unknown) => settleCleanRequest(noteId, String(e)),
  );
}

/** The note's title: an autosizing single-line box, or — while a title is being
 * written for it (#90) — a shimmer standing in for it.
 *
 * Standing IN for the box rather than dimming it is the point. The text there
 * is about to be replaced, so leaving it on screen faded shows the wrong answer
 * while the right one loads. The wrapper carries `nd-title` and an invisible
 * space so the line box is exactly the height the real title occupies and the
 * meta row beneath it can't jump.
 *
 * Exported for the `pnpm mock` harness (see TranscriptEditor): the two states
 * are a layout question, and jsdom can't answer one.
 */
export function NoteTitleBox({
  title,
  onChange,
  readOnly,
  writing,
}: {
  title: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  writing: boolean;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLTextAreaElement | null>(null);

  // Auto-grow so long titles wrap onto a second line instead of horizontally
  // clipping at the right edge of the page.
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, []);
  useEffect(fit, [fit, title, writing]);

  // Wrapping depends on the column's width, not only on the text, and the column
  // widens when the context panel closes or is dragged. Watching React state
  // won't do: the effect would run at commit, before the 300ms max-width
  // transition has moved, and re-bake the pre-transition height — which is how a
  // title that no longer wraps kept its two-line height and left a gap above the
  // meta bar. Observe the textarea itself so we refit on every frame of the
  // transition and every drag tick. The height writes are idempotent, so this
  // settles after one extra callback rather than looping.
  //
  // `writing` is a dependency of both because the textarea UNMOUNTS behind the
  // shimmer — without re-running, these would measure, and watch, a node that is
  // no longer in the document once the real box comes back.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = -1;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w === lastWidth) return;
      lastWidth = w;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, writing]);

  if (writing) {
    return (
      <div className="nd-title mb-4 relative" role="status" aria-label={t`Writing a title`}>
        <span className="invisible">&nbsp;</span>
        <span className="skeleton absolute left-0 top-[0.2em] bottom-[0.2em] w-[55%]" />
      </div>
    );
  }
  return (
    <textarea
      ref={ref}
      value={title}
      onChange={(e) => onChange(e.target.value)}
      readOnly={readOnly}
      onKeyDown={(e) => {
        // Block Enter so the title behaves like a single-line conceptual field —
        // text still wraps when wider than the column, but the user can't
        // accidentally introduce a literal newline.
        if (e.key === "Enter") {
          e.preventDefault();
          (e.currentTarget as HTMLTextAreaElement).blur();
        }
      }}
      placeholder={t`New note`}
      rows={1}
      className="nd-bare nd-title block w-full mb-4 placeholder:text-[var(--color-text-muted)]/50 resize-none overflow-hidden focus:outline-none"
    />
  );
}

/** Regenerate a note's title on demand (#90), surfacing any failure as a toast.
 *
 * The automatic titler is silent — a user who never asked for a title must not
 * be told one failed. This one is not: the user pressed a button and is owed an
 * answer, including "the model gave back nothing usable, so your title is
 * unchanged".
 */
async function runGenerateTitle(noteId: string, onTitle: (title: string) => void) {
  try {
    const title = await ipc.noteGenerateTitle(noteId, true);
    if (title) {
      onTitle(title);
      return;
    }
    useRecordingStore.getState().pushError({
      noteId,
      kind: "title",
      message: i18n._(msg`The model gave back nothing usable, so the title is unchanged.`),
    });
  } catch (e) {
    useRecordingStore.getState().pushError({ noteId, kind: "title", ...failure(e) });
  }
}

// Why transcript editing is locked, in the words of the state it is in. The
// post-stop chain rewrites the transcript wholesale, so the lock outlives the
// recording by however long the tail and the diarize pass take.
const LOCK_WHILE_RECORDING = msg`Editing is paused while recording`;

function transcriptLockCopy(state: {
  stopping: boolean;
  diarizing: boolean;
  importing: boolean;
}): string {
  if (state.stopping) return i18n._(msg`Editing is paused while the transcript finishes`);
  if (state.diarizing) return i18n._(msg`Editing is paused while speakers are identified`);
  if (state.importing) return i18n._(msg`Editing is paused while the audio is transcribed`);
  return i18n._(LOCK_WHILE_RECORDING);
}

export function Note() {
  const { t } = useLingui();
  const { id } = useParams<{ id: string }>();
  const { sidebarCollapsed } = useOutletContext<LayoutOutletContext>();
  const upsert = useNotesStore((s) => s.upsertLocal);
  const refreshNotes = useNotesStore((s) => s.refresh);
  const removeNote = useNotesStore((s) => s.removeLocal);
  const folders = useNotesStore((s) => s.folders);
  const note = useNotesStore((s) => s.notes.find((n) => n.id === id));
  // Every note in the active workspace. `notes_list` includes each one's full
  // transcript, so the cross-note rename (#116 part 2) needs no extra query to
  // find or count the notes it will rewrite.
  const allNotes = useNotesStore((s) => s.notes);
  const replaceTranscript = useNotesStore((s) => s.replaceTranscript);
  const [draft, setDraft] = useState<TNote | null>(null);
  // Version history panel + a nonce so restoring re-seeds the body editor
  // (initialBody is memoised on the note id, which doesn't change on restore).
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [restoreNonce, setRestoreNonce] = useState(0);
  // "Created by" attribution — resolves to a name only when the note was
  // authored by a teammate in the active workspace (null when it's yours,
  // local, or unresolvable). Called unconditionally before the early return.
  const ownerName = useOwnerName(draft?.owner ?? null);
  // Name of the workspace this note is shared with (for the visibility row).
  // Reads are workspace-scoped, so a note with a workspace_id belongs to the
  // active one. Empty workspace_id = Private / local-only.
  const sharedWorkspace = useCloudStore((s) => s.status.current_workspace?.name);
  const activeWorkspaceId = useCloudStore((s) => s.status.current_workspace?.id ?? "");
  const navigate = useNavigate();
  // When signed in, the note's workspace becomes editable (move it between
  // Personal and any workspace you belong to). Signed out → static row only.
  const cloudLoggedIn = useCloudStore((s) => s.status.logged_in);
  // Per-note sync state: true while this note has an unpushed change queued.
  const notePending = useCloudStore((s) => (draft ? s.pendingNoteIds.has(draft.id) : false));
  // Read-only when you're a viewer in THIS NOTE's workspace (derive the role
  // from the note's own workspace_id, not the active workspace — a deep-linked
  // or mid-switch note can belong to a different one).
  const myWorkspaces = useCloudStore((s) => s.status.workspaces);
  const billingEnabled = useCloudStore((s) => s.status.billing_enabled);
  // Our own user id — to distinguish our recording lock from a teammate's.
  const myUserId = useCloudStore((s) => s.status.user?.id);
  const myName = useCloudStore((s) => s.status.user?.name ?? null);
  const noteWs = draft?.workspace_id
    ? myWorkspaces.find((w) => w.id === draft.workspace_id)
    : undefined;
  const isViewer = noteWs?.role === "viewer";
  // On humla-cloud, a workspace with no active/trialing subscription is read-only
  // until it's paid — the server blocks writes, so mirror that in the UI rather
  // than letting edits look saved locally but silently fail to sync.
  const lockedByPlan = billingEnabled && !!noteWs && !planIsLive(noteWs);
  // The owner can resolve a plan lock from right here, so the banner offers the
  // trial sheet instead of naming a Settings path to walk to.
  const canFixPlan = lockedByPlan && noteWs?.role === "owner";
  const readOnly = !!draft?.workspace_id && (isViewer || lockedByPlan);
  // Mirror into a ref so the memoised patch callbacks can gate without changing
  // identity (which would bust the transcript-view memos).
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const [billingOpen, setBillingOpen] = useState(false);
  const [uiLang, setUiLang] = useState<string>("no");
  const [globalProvider, setGlobalProvider] = useState<string>("openai");
  // Device-wide audio retention (#24). Off is the shipped default, so an
  // unresolved read means off — don't promise a player that isn't coming. Read
  // through the settings bus, not a plain fetch: Settings is a dialog over a
  // *pinned* router location, so this view never sees the trip to /settings and
  // back and can't use navigation as its cue to re-read.
  const keepAudioSetting = useLiveSetting("keep_audio") === "true";
  // Live reasoning + content streamed from the local LLM. Cleared each time a
  // new summarize starts and again when the summary lands. Scoped by note id
  // so a delta from a different note's run doesn't leak into this view.
  const [thinkingStream, setThinkingStream] = useState<string>("");
  const reasoningChars = thinkingStream.length;
  const [contentStream, setContentStream] = useState<string>("");
  const [thinkingExpanded, setThinkingExpanded] = useState<boolean>(true);
  const [panelOpen, setPanelOpen] = useState<boolean>(readPanelOpen);
  // Only the user's own open/close is remembered; the recording's auto-open
  // below sets the state directly and is undone by the next note.
  const choosePanelOpen = useCallback((open: boolean) => {
    setPanelOpen(open);
    writePanelOpen(open);
  }, []);
  useEffect(() => {
    setPanelOpen(readPanelOpen());
  }, [id]);
  const [activeTab, setActiveTab] = useState<"summary" | "transcript" | "chat">("summary");
  const location = useLocation();
  const showFindRoot = useCallback((field: SnippetField) => {
    if (field === "notes") return;
    setActiveTab(field);
    setPanelOpen(true);
  }, []);
  const find = useNoteFind(draft?.id === id ? draft : null, showFindRoot);
  // Chat session chrome for the panel header (issue #62). ChatPanel owns all
  // chat state and publishes this projection up; the header's +/history buttons
  // render purely from it. null = no chat chrome (provider not ready / no tab).
  const [chatControls, setChatControls] = useState<ChatSessionControls | null>(null);
  const handleChatControls = useCallback((c: ChatSessionControls | null) => setChatControls(c), []);
  // This pane is always note-anchored (#94); the library-wide surface is #95.
  // Memoised so the panel isn't handed a fresh object on every Note render, and
  // null until the note loads — deliberately NOT `noteId: ""`, which is the
  // sentinel #82's decision record forbids and #93's backend rejects outright.
  const chatTarget = useMemo<ChatTarget | null>(
    () => (draft ? { kind: "note", noteId: draft.id } : null),
    [draft?.id],
  );
  const chatTargetKey = chatTarget ? targetKey(chatTarget) : null;
  const [panelWidth, setPanelWidth] = useState<number>(readPanelWidth);
  // The width the two columns share, watched rather than derived: it is the
  // window minus the nav card, and the nav card collapses. Drives the clamp
  // that keeps the panel from squeezing the body column past what its toolbar
  // can survive — see PANEL_MIN / BODY_MIN. A state ref, because the columns
  // only mount once the note has loaded; measured before paint, or the panel
  // draws uncapped and then animates down to the cap.
  const [columnsEl, setColumnsEl] = useState<HTMLDivElement | null>(null);
  const [columnsWidth, setColumnsWidth] = useState(0);
  useLayoutEffect(() => {
    if (!columnsEl) return;
    setColumnsWidth(columnsEl.clientWidth);
    const ro = new ResizeObserver(([entry]) => setColumnsWidth(entry.contentRect.width));
    ro.observe(columnsEl);
    return () => ro.disconnect();
  }, [columnsEl]);
  // How wide the panel may actually be right now. Before #146 the drag handler
  // clamped to a flat 320–720 with no regard for the window, so on a
  // minimum-size window the panel could be dragged over the whole view and
  // leave the body column at zero — taking its toolbar with it. The floor is
  // `PANEL_FLOOR`, not `PANEL_MIN`: on a window too narrow for both, a panel
  // slightly under its nominal minimum is a better answer than a body column
  // that can't hold its own toolbar.
  const maxPanelWidth =
    columnsWidth > 0
      ? Math.max(PANEL_FLOOR, Math.min(PANEL_MAX, columnsWidth - BODY_MIN))
      : PANEL_MAX;
  const effectivePanelWidth = Math.min(panelWidth, maxPanelWidth);
  const [resizing, setResizing] = useState<boolean>(false);
  const saveTimer = useRef<number | null>(null);
  const devMode = useDeveloperMode();
  // Playback bundle: the mixed WAV path (converted to a tauri:// asset
  // URL) and the per-turn timeline driving highlight rendering. Both
  // null/empty means this note pre-dates the playback feature or its
  // bundle hasn't been written yet — we fall back to the plain
  // TranscriptEditor in that case.
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  // Whether the merged timelines account for every word of the transcript
  // (#169). Repair-on-open makes this true for the shapes it can explain; it
  // stays false for the ones it can't — a timeline present but short because
  // malformed lines were skipped, an asset that never downloaded — and the
  // reader then shows the whole transcript plainly rather than a turn list
  // that silently omits part of it. The comparison is the backend's; the
  // client never re-derives the grouping rule.
  const [timelineCoversTranscript, setTimelineCoversTranscript] = useState(true);
  // Recording sessions (#16): every take on this note, in order. Drives the
  // playback carousel + the session-switched player. Empty for notes with no
  // recordings.
  const [sessions, setSessions] = useState<NoteSession[]>([]);

  // Pending field changes accumulated across the debounce window. The
  // single saveTimer used to capture only one field's value per cycle —
  // editing title then body within 300 ms would clear the title's
  // setTimeout and never persist it. This object collects every field
  // touched since the last flush; `flushSave` sends it as one partial
  // update and clears it.
  const pendingChanges = useRef<Partial<TNote>>({});
  // Batches sent but not yet confirmed, with the fields each carries. A flush
  // awaits them, and `isUnsaved` reads them: between a batch leaving the queue
  // and its IPC returning, the store still holds the previous value.
  const inFlightSaves = useRef(new Map<Promise<void>, Partial<TNote>>());
  // Mirror of the latest draft so the unmount flush can read it without
  // capturing a stale snapshot.
  const draftRef = useRef<TNote | null>(null);
  draftRef.current = draft;
  // Set once the note is deleted for good under this view: nothing may save
  // to it or put it back in the store.
  const purged = useRef(false);
  const { policy: notePolicy, managedBy, retentionDays, audit } = useNoteOrgPolicy(draft?.workspace_id);
  // The audio gate as the backend applies it to this note.
  const keepAudio = keepAudioSetting && !notePolicy.audio_forbidden;
  const draftId = draft?.id;
  const opensRecorded = recordsOpens(audit, draft?.workspace_id);
  useEffect(() => {
    if (draftId && opensRecorded) reportOpened(draftId);
  }, [draftId, opensRecorded]);

  useEffect(() => {
    let cancelled = false;
    ipc.getSetting("language").then((v) => {
      if (!cancelled && v) setUiLang(v);
    });
    ipc.getSetting("summary_provider").then((v) => {
      if (!cancelled && v) setGlobalProvider(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The one way a field edit reaches the database: the debounce timer, the
  // unmount, and every action that reads the note back from the backend
  // (Export, Send to webhook), which awaits it so the backend works from what
  // the user sees. Resolves once the queued batch and every batch already in
  // flight have landed; rejects if one of them failed.
  //
  // One note per batch by construction: `Layout` keys the routed view on the
  // pathname, so this component is remounted for every note and the unmount
  // flush below sends the last one's batch before the next note's can start.
  const flushSave = useCallback((): Promise<void> => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const changes = pendingChanges.current;
    pendingChanges.current = {};
    const noteId = draftRef.current?.id;
    if (noteId && !purged.current && Object.keys(changes).length > 0) {
      const save: Promise<void> = ipc
        .updateNote(noteId, changes as Parameters<typeof ipc.updateNote>[1])
        .then(() => {
          // The draft as it is now, which may hold newer edits than this batch
          // (their own batch saves them).
          const latest = draftRef.current;
          if (latest && !purged.current) upsert({ ...latest, ...changes });
        })
        .finally(() => inFlightSaves.current.delete(save));
      inFlightSaves.current.set(save, changes);
    }
    return Promise.all(inFlightSaves.current.keys()).then(() => undefined);
  }, [upsert]);

  // Queue one field edit. Edits within 300 ms go out as one partial update.
  const queueSave = useCallback(
    <K extends keyof TNote>(field: K, value: TNote[K]) => {
      pendingChanges.current = { ...pendingChanges.current, [field]: value };
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flushSave().catch(warnSaveFailed), 300);
    },
    [flushSave],
  );

  // Whether the store may not hold `field`'s latest value yet: an edit is still
  // queued, or its save hasn't come back.
  const isUnsaved = useCallback(
    (field: keyof TNote) =>
      field in pendingChanges.current ||
      [...inFlightSaves.current.values()].some((changes) => field in changes),
    [],
  );

  // On unmount, send any edits whose timer hasn't fired yet. Fire-and-forget —
  // the Tauri invoke promise survives the React teardown. Without this,
  // navigating away within the 300 ms window loses the user's last edit.
  useEffect(() => () => void flushSave().catch(warnSaveFailed), [flushSave]);

  useEffect(() => {
    let cancelled = false;
    if (id) {
      ipc.getNote(id).then((n) => {
        if (!cancelled) {
          setDraft(n);
          upsert(n);
        }
      });
    }
    return () => { cancelled = true; };
  }, [id, upsert]);

  // Deleted for good (organisation retention, or withdrawn by its author):
  // close it, dropping edits that have nowhere left to go.
  useEffect(() => {
    if (!id) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onNotesPurged((ids) => {
      if (!ids.includes(id)) return;
      purged.current = true;
      pendingChanges.current = {};
      removeNote(id);
      const folderId = draftRef.current?.folder_id;
      navigate(folderId ? `/folder/${folderId}` : "/all-notes");
    }).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [id, navigate, removeNote]);

  // Resolved summary provider for *this* note: per-note override beats global.
  // Used to gate the live-reasoning panel — cloud OpenAI never streams
  // thinking content, so showing the dropdown there would be a permanent
  // "waiting for the model…" placeholder that never becomes anything.
  const effectiveProvider =
    draft?.summary_provider && draft.summary_provider.length > 0
      ? draft.summary_provider
      : globalProvider || "openai";
  const isLocalProvider = effectiveProvider === "local";

  const recPhase = useRecordingStore((s) => s.status);
  // Per-note summary state lives on its own channel (`summary_status`)
  // so summarising one note can't clobber another note's recording
  // state in the shared `recording_status` slot.
  const isSummarizing = useRecordingStore((s) => !!draft && !!s.summarizing[draft.id]);
  // A title call is in flight for this note (#90) — from the post-stop chain or
  // from ⋯ → Regenerate title; the backend brackets both with the same event,
  // so there is nothing local to keep in step.
  const isTitling = useRecordingStore((s) => !!draft && !!s.titling[draft.id]);
  // A deferred transcription is replaying this note's retained audio (#146).
  // Its own channel, like summary and title: a live recording on another note
  // may be running the whole time, and this must not read as one.
  const isTranscribing = useRecordingStore(
    (s) => !!draft && !!s.transcribing[draft.id],
  );
  // Takes captured with "Transcribe manually" on that still hold their audio
  // (#146). The backend decides both halves — untranscribed AND audio still on
  // disk — so a take whose audio was swept away never offers an action that
  // can only fail.
  const pendingTakes = sessions.filter((sess) => sess.canTranscribe).length;
  const pendingTranscription = pendingTakes > 0;
  // Any take whose raw streams are still on disk can be re-run — for a
  // recording that came back off the wrong language or the wrong model. Same
  // backend answer as `canTranscribe`, one condition looser.
  const canRetranscribe = sessions.some((sess) => sess.canRetranscribe);
  const isRediarizing = useRecordingStore(
    (s) => !!draft && !!s.diarizing[draft.id],
  );
  const isThisNoteActive = !!draft && recPhase.noteId === draft.id;
  const isRecording = isThisNoteActive && recPhase.phase === "recording";
  const isPaused = isThisNoteActive && recPhase.phase === "paused";
  const isStarting = isThisNoteActive && recPhase.phase === "starting";
  const isStopping = isThisNoteActive && recPhase.phase === "stopping";
  // Diarization on THIS note: the post-stop chain of a capture that just
  // finished (global phase), or a Re-diarize / unify the user pressed here
  // (per-note channel, #187 — `recording_status` describes the live capture and
  // nothing else, so a re-diarize can't be read off it).
  const isDiarizing = (isThisNoteActive && recPhase.phase === "diarizing") || isRediarizing;
  // A file import replaying through the pipeline. Treated like a live capture
  // for UI purposes (transcript streams in, Record/Summarize hidden) but has no
  // pause/stop controls — the sidecar replays once and finishes on its own.
  const isImporting = isThisNoteActive && recPhase.phase === "importing";
  const recActive = isStarting || isRecording || isPaused || isStopping || isDiarizing || isImporting;

  // When a recording or import starts on this note, surface the live
  // transcript: open the context panel and switch to its Transcript tab.
  useEffect(() => {
    if (isStarting || isRecording || isImporting) {
      setPanelOpen(true);
      setActiveTab("transcript");
    }
  }, [isStarting, isRecording, isImporting]);

  // Drag-to-resize for the context panel. A handle on the panel's left edge
  // adjusts its width (clamped to `maxPanelWidth`, which accounts for the
  // window); persisted to localStorage. The width transition is suppressed
  // mid-drag so it tracks the cursor.
  const panelWidthRef = useRef(panelWidth);
  panelWidthRef.current = panelWidth;
  const maxPanelWidthRef = useRef(maxPanelWidth);
  maxPanelWidthRef.current = maxPanelWidth;
  const resizeStartRef = useRef<{ x: number; w: number } | null>(null);
  const beginResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizeStartRef.current = { x: e.clientX, w: panelWidthRef.current };
    setResizing(true);
  }, []);
  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const s = resizeStartRef.current;
      if (!s) return;
      // The drag floor is `PANEL_MIN` wherever there's room for it — dragging
      // below the nominal minimum on a wide window was never allowed and
      // isn't now. `PANEL_FLOOR` is reachable only when the cap itself has
      // been pushed under `PANEL_MIN` by a narrow window.
      const cap = maxPanelWidthRef.current;
      const floor = Math.min(PANEL_MIN, cap);
      setPanelWidth(Math.min(cap, Math.max(floor, s.w + (s.x - e.clientX))));
    };
    const onUp = () => {
      setResizing(false);
      writePanelWidth(panelWidthRef.current);
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizing]);

  // Recording lock for shared notes: poll who is recording this note so we can
  // show "X is recording…" and disable Record. Skipped for Personal notes and
  // while WE are the active recorder (we hold the lock then, so the backend
  // would just report ourselves). Cleared on any error → never blocks recording.
  const [lockedBy, setLockedBy] = useState<{ holderId: string; holderName: string } | null>(null);
  const noteWsId = draft?.workspace_id;
  useEffect(() => {
    if (!id || !noteWsId || isThisNoteActive) {
      setLockedBy(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const s = await ipc.noteRecordingStatus(id);
        if (cancelled) return;
        setLockedBy(s && s.holderId !== myUserId ? s : null);
      } catch {
        if (!cancelled) setLockedBy(null);
      }
    };
    poll();
    const timer = window.setInterval(poll, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id, noteWsId, isThisNoteActive, myUserId]);

  // Subscribe once per note id. Only append a delta if it belongs to this
  // note — defensive in case multiple summary calls are interleaved.
  //
  // The cancelled flag is load-bearing under React StrictMode (dev-only):
  // effects run mount → cleanup → mount again to surface lifecycle bugs.
  // Tauri's listen() is async, so a naive `.then((u) => unsubs.push(u))`
  // races: the first cleanup runs while the Promise is still pending, so
  // unsubs is empty and the listener leaks. The second mount adds a *new*
  // listener; both stay alive and every event fires twice — which is what
  // produced the "ThinkingThinking ProcessProcess" doubling in the
  // reasoning panel. The flag-and-immediately-unsub pattern below cleans
  // up listeners that finish registering after their effect was torn down.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const unsubs: (() => void)[] = [];
    const claim = (u: () => void) => {
      if (cancelled) u();
      else unsubs.push(u);
    };
    onSummaryThinkingDelta((e) => {
      if (e.noteId === id) setThinkingStream((s) => s + e.delta);
    }).then(claim);
    onSummaryContentDelta((e) => {
      if (e.noteId === id) setContentStream((s) => s + e.delta);
    }).then(claim);
    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [id]);

  // Reset the streams when a new summarize starts (phase transitions to
  // summarizing) and again when it ends — keeps stale text from sticking.
  useEffect(() => {
    if (isSummarizing) {
      setThinkingStream("");
      setContentStream("");
      setThinkingExpanded(true);
    }
  }, [isSummarizing]);

  // Once the saved summary lands, fold the reasoning panel away. Users can
  // still re-expand it from the header to inspect the trace.
  const summaryText = draft?.summary ?? "";
  useEffect(() => {
    if (summaryText.trim().length > 0) setThinkingExpanded(false);
  }, [summaryText]);

  // Auto-scroll the reasoning panel to the latest chunk so users see the
  // model thinking live without having to chase the scrollbar themselves.
  const reasoningRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = reasoningRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thinkingStream]);

  // Always pull summary updates from the store. Pull transcript updates only
  // while a recording or diarization is in flight — otherwise our debounced
  // save round-trips through the store and clobbers in-progress edits.
  // Diarization replaces the transcript wholesale, so we want the editor to
  // reflect that update immediately.
  const allowTranscriptSync =
    isRecording ||
    isPaused ||
    isStarting ||
    isStopping ||
    isDiarizing ||
    isImporting ||
    isTranscribing;
  useEffect(() => {
    if (!note || !draft || note.id !== draft.id) return;
    setDraft((d) => {
      if (!d) return d;
      const nextSummary = note.summary;
      const nextTranscript = allowTranscriptSync ? note.transcript : d.transcript;
      // A cloud pull can land the body *after* we read the row — see
      // shouldAdoptRemoteBody for why adopting is gated on an empty draft with
      // nothing queued for save.
      const nextBody = shouldAdoptRemoteBody(d.body, note.body, "body" in pendingChanges.current)
        ? note.body
        : d.body;
      // The automatic titler (#90) is a backend write: it reaches the store via
      // `notes_changed`, and without adopting it here the new title shows up in
      // the sidebar while this note's title box still reads "Recording 19 Aug
      // 14:32". Guarded like the body — see shouldAdoptRemoteTitle.
      const nextTitle = shouldAdoptRemoteTitle(d.title, note.title, "title" in pendingChanges.current)
        ? note.title
        : d.title;
      if (
        d.summary === nextSummary &&
        d.transcript === nextTranscript &&
        d.body === nextBody &&
        d.title === nextTitle &&
        d.created_at === note.created_at
      ) {
        return d;
      }
      return {
        ...d,
        summary: nextSummary,
        transcript: nextTranscript,
        body: nextBody,
        title: nextTitle,
        created_at: note.created_at,
      };
    });
  }, [note?.transcript, note?.summary, note?.body, note?.title, note?.created_at, allowTranscriptSync]);

  // #90's other half: a note that is typed and never recorded gets its title
  // here, at a body-settled checkpoint. The post-stop recording chain covers
  // everything that was recorded.
  //
  // The effect re-runs on every keystroke, so the timer restarts each time and
  // only a real pause in typing reaches the call — this IS the debounce. The
  // ref makes it one shot per note per view: a model that answers with junk
  // doesn't get asked again every time the user resumes typing, and the ⋯ menu
  // is the way to try again.
  const bodyTitledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!draft) return;
    if (bodyTitledRef.current === draft.id) return;
    if (
      !shouldRequestTitleForBody({
        title: draft.title,
        bodyText: htmlToText(draft.body),
        hasTranscript: draft.transcript.trim() !== "",
        // ANY capture, not this note's. `recActive` is note-scoped, so it would
        // let a typed note B fire a model call while note A records — exactly
        // the contention for the GPU (and for a local Ollama model's slot) that
        // keeping this out of a recording is for.
        recording: recPhase.noteId !== null,
        readOnly,
      })
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      bodyTitledRef.current = draft.id;
      // Silent, like the post-stop path: the user didn't ask for a title, so a
      // provider they haven't configured must not toast them. The backend
      // re-checks eligibility, and `notes_changed` carries the result back.
      void ipc.noteGenerateTitle(draft.id, false).catch(() => {});
    }, TITLE_BODY_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [draft?.id, draft?.title, draft?.body, draft?.transcript, recPhase.noteId, readOnly]);

  // Re-fetch the playback bundle whenever the note id or recording
  // phase changes. The post-stop diarize step writes the bundle, so
  // depending only on draft.id would leave the player hidden until
  // the user navigates away and back. Stable recording_phase
  // transitions: stopping → diarizing → idle — by the time we land
  // on idle, the bundle exists. A re-diarize rewrites the timeline and
  // playback.wav without touching that phase (#187), so it has to be here on
  // its own flag, the way a deferred transcription already is.
  useEffect(() => {
    if (!draft) return;
    let cancelled = false;
    (async () => {
      let [path, tl, sess] = await Promise.all([
        ipc.notePlaybackPath(draft.id).catch(() => null),
        ipc.noteTimeline(draft.id).catch((): TimelineEntry[] => []),
        ipc.noteSessions(draft.id).catch((): NoteSession[] => []),
      ]);
      // Something's missing locally and the note is shared → pull it from the
      // workspace. Prefer per-session sync (#16): rebuild sessions.json + fetch
      // each take's playback/timeline. Fall back to the legacy single-file
      // notes.audio for notes that predate sessions (or were uploaded by an old
      // client).
      //
      // A MISSING TIMELINE is reason enough to ask, not just missing audio. The
      // gate used to be `!path` alone, which had a trap: the legacy fallback
      // writes a flat playback.wav and no timeline at all, so one visit through
      // it left `path` non-null forever and the per-session pull — the only
      // thing that fetches timelines — was never attempted again for that note.
      // A teammate's note stayed permanently without word timings, and with
      // them, without speaker labels.
      if (
        needsSessionPull({
          shared: !!draft.workspace_id,
          hasLocalPlayback: !!path,
          timelineEntries: tl.length,
        })
      ) {
        let got = await ipc.downloadNoteSessions(draft.id).catch(() => false);
        // Only worth the legacy round-trip if we still have no audio at all.
        if (!got && !path) {
          got = await ipc.downloadNoteAudio(draft.id).catch(() => false);
        }
        if (got && !cancelled) {
          path = await ipc.notePlaybackPath(draft.id).catch(() => null);
          sess = await ipc.noteSessions(draft.id).catch(() => sess);
          tl = await ipc.noteTimeline(draft.id).catch(() => tl);
        }
      }
      if (cancelled) return;

      // Repair before rendering (#169). Transcript text that no session
      // timeline accounts for is invisible in the styled reader, and the first
      // rebuild deletes it outright — cycling a speaker pill is one click and
      // reads as cosmetic. Synthesizing its session here puts the repair ahead
      // of every one of those paths, since all four are UI actions on an
      // already-open note.
      //
      // AFTER the session pull above, not before: a shared note whose
      // timelines are still arriving would otherwise get a synthesized session
      // for text the download was about to account for, and the words would
      // land twice.
      //
      // Viewers repair too. The synthesized session is derived from the note's
      // own transcript and written locally, so a read-only note is no less
      // entitled to it — what a viewer skips is the upload, which the server
      // would reject anyway. Skipping the call outright would leave a
      // teammate's note on the turn list with text missing from it, which is
      // the bug rather than a polite version of it.
      //
      // On failure the answer is "not covered", not "fine": a repair we
      // couldn't run is exactly when the turn list is most likely to be hiding
      // something, and the plain reader loses highlighting rather than words.
      const repair =
        tl.length === 0
          ? { repaired: false, coversTranscript: true }
          : await ipc
              .noteTimelineRepair(draft.id)
              .catch(() => ({ repaired: false, coversTranscript: false }));
      if (cancelled) return;
      if (repair.repaired) {
        tl = await ipc.noteTimeline(draft.id).catch(() => tl);
        sess = await ipc.noteSessions(draft.id).catch(() => sess);
        if (!readOnlyRef.current) void ipc.uploadNoteSessions(draft.id).catch(() => {});
        if (cancelled) return;
      }
      setTimelineCoversTranscript(repair.coversTranscript);

      setPlaybackUrl(path ? convertFileSrc(path) : null);
      setTimeline(tl);
      setSessions(sess);
      // The mirror image, for takes recorded HERE: re-attach any per-session
      // asset the server never received. The post-recording upload is a single
      // fire-and-forget call with no retry, so quitting the app (or a dropped
      // network) inside the minute after a recording stranded the timeline on
      // this device — the note synced, teammates got the text, and nobody ever
      // got the speaker labels. Repairing on open costs one lookup and re-sends
      // nothing the server already holds. Viewers skip it; the server would
      // reject the write anyway.
      if (draft.workspace_id && sess.length > 0 && !readOnlyRef.current) {
        void ipc.repairNoteSessions(draft.id).catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
    // keepAudio is a dep so turning retention back on fetches a shared note's
    // audio right away (#24) rather than on the next open. The backend enforces
    // the rule; this only decides when to ask again.
    //
    // isTranscribing is a dep for the same reason recPhase.phase is (#146): a
    // deferred transcription writes this note's timeline and flips its take to
    // transcribed, and it deliberately never touches the recording phase — so
    // without this the reader would keep rendering the pre-transcription
    // sessions until the user navigated away and back.
  }, [draft?.id, draft?.workspace_id, recPhase.phase, keepAudio, isTranscribing, isRediarizing]);

  // patch / patchProvider intentionally read from `draftRef.current`
  // rather than the `draft` closure so they can stay stable across
  // renders — keeps the React.memo on TranscriptEditor / TranscriptView
  // / TranscriptPlayer effective (otherwise a fresh function ref would
  // bust the memo on every parent render).
  const patch = useCallback(
    (field: "title" | "body" | "transcript" | "summary_preset" | "language", value: string) => {
      const cur = draftRef.current;
      if (!cur) return;
      if (readOnlyRef.current) return; // viewer: no local edits (server rejects too)
      setDraft({ ...cur, [field]: value });
      queueSave(field, value);
    },
    [queueSave],
  );

  // ⋯ → Regenerate title (#90). The title box goes read-only and dims while the
  // model works — the menu closes on select, so that is the only place a busy
  // state can actually be seen, and it is where the user is already looking.
  //
  // Adopting the result bypasses shouldAdoptRemoteTitle deliberately: that guard
  // refuses to overwrite a user-owned title, and here the user asked for exactly
  // that. The backend has already persisted it, so this only catches the draft up
  // — and drops any queued rename, which the user has just superseded.
  const regenerateTitle = useCallback(() => {
    const cur = draftRef.current;
    if (!cur) return;
    void runGenerateTitle(cur.id, (title) => {
      delete pendingChanges.current.title;
      setDraft((d) => (d ? { ...d, title } : d));
    });
  }, []);

  // Empty-string-as-null for summary_provider. "" clears the override and
  // lets the global setting kick in; "openai" / "local" sets it explicitly.
  const patchProvider = useCallback(
    (value: string) => {
      const cur = draftRef.current;
      if (!cur) return;
      if (readOnlyRef.current) return; // viewer: read-only
      setDraft({ ...cur, summary_provider: value });
      queueSave("summary_provider", value);
    },
    [queueSave],
  );

  // Stable callbacks for the memoized transcript components. Without
  // these, fresh arrow refs every parent render would bust React.memo
  // and re-render the whole transcript on every keystroke elsewhere.
  const onTranscriptChange = useCallback((v: string) => patch("transcript", v), [patch]);

  // Existing notes have plain-text bodies; wrap them in <p> tags so Tiptap
  // renders sensible paragraphs on first load. New bodies are stored as HTML.
  const initialBody = useMemo(() => {
    if (!draft) return "";
    const b = draft.body;
    if (!b) return "";
    if (b.trimStart().startsWith("<")) return b;
    return b
      .split(/\n{2,}/)
      .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br />")}</p>`)
      .join("");
    // Keyed on the body value, not just the id: a late-arriving cloud body has to
    // reach the editor. Cursor-safe because `patch` stores the editor's own HTML,
    // so on a keystroke this recomputes to exactly what the editor already holds
    // and NoteEditor's equality guard makes the re-sync a no-op.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id, draft?.body, restoreNonce]);

  const dateChip = useMemo(() => (draft ? formatDateChip(draft.created_at) : t`Today`), [draft, t]);

  // Drop a partial streamed response. The Summary panel falls back to
  // `contentStream` once `isSummarizing` clears, so a run that died mid-stream
  // would otherwise leave a truncated summary on screen next to the error toast
  // while the DB holds nothing. Both entry points route their failure here,
  // since either one streams into this same panel.
  const clearSummaryStream = () => setContentStream("");

  // Suggestion source for the speaker-rename picker (#116), fetched once there is
  // a transcript to label. Must stay ABOVE the `!draft` return below: a hook
  // after an early return changes the hook count as soon as a note loads.
  const speakerSuggestions = useSpeakerSuggestions(
    !!draft && draft.transcript.trim().length > 0 && !readOnly,
  );
  const hasMeeting = useHasMeeting(draft?.id);
  const meetingNoteId = hasMeeting ? draft?.id : undefined;
  const readNames = useMemo(
    () => (meetingNoteId ? () => readInvited(meetingNoteId) : undefined),
    [meetingNoteId],
  );

  // How many OTHER notes carry each of this note's speaker labels (#116 part 2),
  // which is what gates the "rename everywhere" choice and puts the number on
  // its button. Counted from transcript text rather than `notes.speakers`: that
  // column is only written by `reindex_note` and can be stale, so the button
  // could otherwise promise a number it doesn't deliver.
  // Every note, with the open one's live draft substituted for the store's copy.
  // `patch` debounces, so the store can lag the transcript on screen by up to a
  // few hundred ms — sweeping off the stale copy would revert edits the user can
  // still see, and count off a transcript that isn't the one being renamed.
  const notesForSweep = useMemo(
    () => (draft ? allNotes.map((n) => (n.id === draft.id ? draft : n)) : allNotes),
    [allNotes, draft],
  );

  const otherNotesWithLabel = useMemo(() => {
    if (!draft) return {};
    const others = notesForSweep.filter((n) => n.id !== draft.id);
    return Object.fromEntries(
      extractSpeakerLabels(draft.transcript).map((label) => [
        label,
        notesWithSpeaker(others, label).length,
      ]),
    );
  }, [notesForSweep, draft]);

  // Clean transcripts (#217). The switch is shown while the setting is on and
  // the note has paragraphs to show or a model to clean with; otherwise the
  // reader is Verbatim whatever was last picked.
  const cleanSetting = useLiveSetting("clean_transcripts");
  const summaryProviderSetting = useLiveSetting("summary_provider");
  const [cleanAvailable, setCleanAvailable] = useState(false);
  useEffect(() => {
    if (!draft?.id || cleanSetting === "false") {
      setCleanAvailable(false);
      return;
    }
    let cancelled = false;
    ipc
      .cleanAvailable(draft.id)
      .then((ok) => {
        if (!cancelled) setCleanAvailable(ok === true);
      })
      .catch(() => {
        if (!cancelled) setCleanAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [draft?.id, draft?.summary_provider, cleanSetting, summaryProviderSetting]);
  const cleaning = useRecordingStore((s) => (draft ? s.cleaning[draft.id] : undefined));
  const cleanError = useRecordingStore((s) => (draft ? s.cleanErrors[draft.id] : undefined));
  const cleanedAt = useRecordingStore((s) => (draft ? s.cleanedAt[draft.id] : undefined));
  const cleanDone = cleaning?.done ?? 0;
  // The Clean view, kept with the note it belongs to so another note's never
  // shows while this one's loads. Read again when the verbatim moved under it
  // (the timeline), a pass wrote paragraphs, or the stored text changed (an
  // edit here, a sync pull).
  const [cleanViewState, setCleanViewState] = useState<{ noteId: string; view: CleanView } | null>(null);
  const [cleanRev, setCleanRev] = useState(0);
  useEffect(() => {
    if (!draft?.id || cleanSetting === "false") return;
    const noteId = draft.id;
    let cancelled = false;
    ipc
      .cleanView(noteId)
      .then((view) => {
        if (!cancelled && view) setCleanViewState({ noteId, view });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [draft?.id, cleanSetting, timeline, cleanedAt, cleanDone, note?.clean_transcript, cleanRev]);
  const cleanView =
    cleanSetting !== "false" && cleanViewState && cleanViewState.noteId === draft?.id && !cleanViewState.view.unreadable
      ? cleanViewState.view
      : null;
  const cleanParagraphs = hasParagraphs(cleanView);
  const cleanOn = cleanSetting !== "false" && (cleanAvailable || cleanParagraphs);
  const transcriptViewSetting = useLiveSetting("transcript_view");
  const transcriptView: TranscriptView = cleanOn
    ? parseTranscriptView(transcriptViewSetting)
    : "verbatim";
  const cleanWords = cleanView?.words ?? 0;
  const cleanedWords = cleanView?.cleanedWords ?? 0;
  // While a pass runs, Clean draws a placeholder for the words it hasn't
  // reached rather than their verbatim text. Not during a recording, whose
  // live text is verbatim until the take is done.
  const cleanPending =
    transcriptView === "clean" && !!cleaning && !recActive && cleanedWords < cleanWords;
  const showsClean = transcriptView === "clean" && !!cleanView && (cleanParagraphs || cleanPending);

  // A paragraph edited or given another speaker: shown at once, then read back.
  const editClean = useCallback(
    async (sessionId: string, turnId: string, edit: CleanEdit) => {
      if (!draft?.id) return;
      const noteId = draft.id;
      setCleanViewState((st) =>
        st && st.noteId === noteId
          ? {
              noteId,
              view: {
                ...st.view,
                takes: st.view.takes.map((take) =>
                  take.sessionId !== sessionId
                    ? take
                    : {
                        ...take,
                        items: take.items.map((i) =>
                          i.kind === "turn" && i.id === turnId
                            ? { ...i, text: edit.text ?? i.text, speaker: edit.speaker ?? i.speaker }
                            : i,
                        ),
                      },
                ),
              },
            }
          : st,
      );
      try {
        await ipc.cleanEdit(noteId, sessionId, turnId, edit);
      } catch (e) {
        useRecordingStore.getState().pushFlash(String(e));
      }
      setCleanRev((r) => r + 1);
    },
    [draft?.id],
  );

  // Clean what hasn't been, the first time Clean is looked at: an older note,
  // a take recorded with the setting off, words a re-diarize or an edit left
  // without a paragraph. Once per note and coverage per app session, so a pass
  // that fails (no model set up, a governed note) isn't retried on every
  // render; its reason shows in the switch's caption instead.
  useLayoutEffect(() => {
    if (!draft?.id || !cleanAvailable || !cleanView || transcriptView !== "clean") return;
    if (activeTab !== "transcript" || recActive || cleaning) return;
    if (cleanWords === 0 || cleanedWords >= cleanWords) return;
    const key = `${draft.id}:${cleanWords}:${cleanedWords}`;
    if (autoCleanTried.has(key)) return;
    autoCleanTried.add(key);
    requestClean(draft.id, "auto");
  }, [draft?.id, cleanAvailable, cleanView, transcriptView, activeTab, recActive, cleaning, cleanWords, cleanedWords]);

  // What Copy hands over (#166). In Clean, the clean transcript the reader
  // shows, labelled like the stored one. In Verbatim, the store's transcript,
  // which per-turn edits, deletes and label cycles (#170) rebuild in the
  // backend and send on `transcript_replaced`: the draft refuses store updates
  // while idle (`allowTranscriptSync`) so a debounced save can't clobber
  // typing. Our own free-text edit still queued or saving is newer, though.
  const copyableTranscript = useCallback(
    () =>
      (showsClean && cleanView ? cleanViewText(cleanView) : null) ??
      (isUnsaved("transcript") ? draftRef.current?.transcript : note?.transcript) ??
      draftRef.current?.transcript ??
      "",
    [note?.transcript, isUnsaved, showsClean, cleanView],
  );
  const speakerLabelCount = useMemo(
    () => extractSpeakerLabels(draft?.transcript ?? "").length,
    [draft?.transcript],
  );
  const rediarize = useRediarize(
    draft?.id ?? null,
    sessions.length > 1,
    !!draft?.transcript.trim() && !readOnly,
  );

  const transcriptReader: TranscriptReader =
    timeline.length === 0 ? "editor" : timelineCoversTranscript ? "player" : "view";
  const findClean = showsClean ? cleanView : null;
  const findTranscript = useMemo<FindText>(() => {
    const text = draft?.transcript ?? "";
    if (!find.open || !text.trim()) return "";
    return transcriptFindText(transcriptReader, text, timeline, findClean);
  }, [find.open, draft?.transcript, transcriptReader, timeline, findClean]);
  const findData = useMemo<FindData | null>(
    () =>
      find.open
        ? {
            notes: htmlToText(draft?.body ?? ""),
            summary: readableSummary(draft?.summary ?? ""),
            transcript: findTranscript,
          }
        : null,
    [find.open, draft?.body, draft?.summary, findTranscript],
  );

  if (!draft) return null;

  // Who may move this note to another workspace: its creator, or a workspace
  // owner/admin (who can reorganize). A plain member can't move a teammate's
  // note out from under them (a move tombstones the shared copy for everyone).
  // `owner` is empty for local/unsynced notes you just made — those are yours.
  const noteWsRole = draft.workspace_id
    ? myWorkspaces.find((w) => w.id === draft.workspace_id)?.role
    : undefined;
  const canMoveWorkspace =
    !draft.owner ||
    draft.owner === myUserId ||
    noteWsRole === "owner" ||
    noteWsRole === "admin";

  const hasSummary = draft.summary.trim().length > 0;
  const summarySource =
    isSummarizing && contentStream.length > 0
      ? contentStream
      : hasSummary
        ? draft.summary
        : contentStream;
  const hasTranscript = draft.transcript.trim().length > 0;
  // Live-feed alignment: while a recording is in flight, pin the
  // collapsed transcript card to its bottom so newly transcribed
  // chunks stay visible. After stop / on a saved note the user is
  // reading from the top, so flip back to top alignment.
  const transcriptLive = isRecording || isPaused || isStopping || isDiarizing || isImporting;

  const languageValue = draft.language || uiLang;
  const languagePicker = (
    <LanguagePicker value={languageValue} onChange={(v) => patch("language", v)} />
  );
  const speakersPicker = (
    <SpeakersPicker
      value={draft.expected_speakers}
      onChange={async (n) => {
        if (!draft || readOnly) return;
        const next = { ...draft, expected_speakers: n };
        setDraft(next);
        await ipc.updateNote(draft.id, { expected_speakers: n });
        upsert(next);
      }}
    />
  );
  const transcriptSummary = [
    LANGUAGES.find((l) => l.value === languageValue)?.label ?? languageValue,
    speakerLabelCount > 0 ? speakerCountLabel(speakerLabelCount) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const transcriptLanguageCode =
    languageValue === "auto"
      ? t({ message: "Auto", comment: "Transcription language: detected automatically" })
      : languageValue.toUpperCase();
  const cleanSwitch = cleanOn && timeline.length > 0 && timelineCoversTranscript;
  const canCleanAgain =
    cleanSwitch &&
    transcriptView === "clean" &&
    cleanAvailable &&
    !cleaning &&
    !readOnly &&
    !recActive &&
    cleanedWords > 0;

  const { to: backTo, label: backLabel } = backLink(location.state, folders, draft.folder_id);
  const otherActiveRecording = recPhase.noteId !== null && recPhase.noteId !== draft.id;
  // Why Record is refused here, or null when it isn't. The backend holds the
  // single capture slot until the previous stop has landed on idle (#182), so
  // a stop that is still draining or diarizing disables this button for what
  // can be minutes.
  const holderName = lockedBy?.holderName;
  const recordBlock = lockedBy
    ? t`${holderName} is recording this note`
    : !otherActiveRecording
      ? null
      : recPhase.phase === "stopping" || recPhase.phase === "diarizing"
        ? t`Finishing the previous recording`
        : t`Another note is recording`;
  const transcriptLockReason = transcriptLockCopy({
    stopping: isStopping,
    diarizing: isDiarizing,
    importing: isImporting,
  });
  const authorName = ownerName ?? myName ?? null;
  // A note with no owner has never synced, so it is this device's own.
  const isMine = !draft?.owner || draft.owner === myUserId;
  const authorInitial = (authorName ?? "?").slice(0, 1).toUpperCase();
  const noteWsName = draft.workspace_id
    ? (noteWs?.name ?? sharedWorkspace ?? t`Workspace`)
    : t`Personal`;
  const wsInitial = noteWsName.slice(0, 1).toUpperCase();

  return (
    <FindRowContext value={find.row}>
    <div ref={setColumnsEl} className="h-full flex min-h-0">
      {/* Body column — toolbar + scrollable writing area. The context
          panel is a sibling card to the right; closing it widens the body
          into a focus-writing mode. */}
      <div className="flex-1 min-w-0 flex flex-col relative">
        <NoteToolbar
          noteId={draft.id}
          backTo={backTo}
          backLabel={backLabel}
          readOnly={readOnly}
          recActive={recActive}
          recordBlock={recordBlock}
          panelOpen={panelOpen}
          onTogglePanel={() => choosePanelOpen(!panelOpen)}
          onSummarizeFailed={clearSummaryStream}
          onRegenerateTitle={regenerateTitle}
          flushEdits={flushSave}
          pendingTranscription={pendingTranscription}
          isTranscribing={isTranscribing}
          sidebarCollapsed={sidebarCollapsed}
        />
        {/* Its own row, so it never sits over the title it may be finding in. */}
        {find.open && findData && (
          <div className="shrink-0 flex justify-end px-3 pb-2">
            <FindBar
              scope={columnsEl}
              data={findData}
              onShowRoot={showFindRoot}
              onRow={find.setRow}
              query={find.query}
              onQuery={find.setQuery}
              startIn={find.startIn}
              focusNonce={find.focusNonce}
              onClose={find.close}
            />
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          <div
            className={cn(
              "mx-auto w-full px-12 pt-3 pb-32 transition-[max-width] duration-300",
              panelOpen ? "max-w-[640px]" : "max-w-[760px]",
            )}
          >
        {readOnly && (
          <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-md border border-[var(--color-line)] bg-[var(--color-pill-hover)] text-xs text-[var(--color-text-muted)]">
            <Eye size={13} strokeWidth={1.5} className="shrink-0" />
            <span className="flex-1">
              {isViewer
                ? t`View-only — you have viewer access to this workspace, so this note can’t be edited.`
                : !canFixPlan
                  ? t`Read-only — this workspace needs an active subscription. Ask the workspace owner to start it.`
                  : noteWs?.plan_status === "past_due"
                    ? t`Read-only — a payment for this workspace didn’t go through, so nothing syncs and nobody can edit.`
                    : t`Read-only until this workspace’s plan is live — nothing syncs and nobody can edit.`}
            </span>
            {canFixPlan && (
              <button
                type="button"
                onClick={() => setBillingOpen(true)}
                className="shrink-0 font-medium text-[var(--color-accent-text)] hover:underline"
              >
                {/* Shared with the sheet's own CTA: a third hand-rolled cascade
                    on plan_status is how "past_due opens the Portal, not a
                    second Checkout" drifts out of true in one of them. */}
                {noteWs ? billingCta(noteWs).label : t`Subscribe`}
              </button>
            )}
          </div>
        )}
        {!readOnly && lockedBy && (
          <div className="mb-4 flex items-center gap-2 px-3 py-2 rounded-md border border-[var(--color-line)] bg-[var(--color-pill-hover)] text-xs text-[var(--color-text-muted)]">
            <Circle size={9} fill="currentColor" strokeWidth={0} className="shrink-0 rec-dot text-[var(--color-record)]" />
            <span>
              <Trans>
                <strong className="font-medium text-[var(--color-text)]">{holderName}</strong> is recording this
                note. Only one person can record a shared note at a time — the transcript will sync here when they
                stop.
              </Trans>
            </span>
          </div>
        )}
        {/* Deliberately outside the banner's own condition: a completed checkout
            makes this note writable, which unmounts the banner — and with it
            would go the sheet, one stage before it offers the first invite. */}
        {noteWs && (
          <NewWorkspaceModal
            open={billingOpen}
            onClose={() => setBillingOpen(false)}
            workspaceId={noteWs.id}
            source="note_banner"
          />
        )}
        {/* A title is being written for this note. Standing in for the box
            rather than dimming it says the right thing — the text there is
            about to be replaced, so showing it fading is showing the wrong
            answer. The wrapper carries `nd-title` and an invisible space so the
            line box is exactly the height the real title occupies, and the bar
            can't move the meta row under it. */}
        <NoteTitleBox
          title={draft.title}
          onChange={(v) => patch("title", v)}
          readOnly={readOnly}
          writing={isTitling}
        />

        <div className="mb-8 pb-4 border-b border-[var(--color-line)]">
          <div className="flex flex-wrap items-center gap-1 -mx-2">
          {authorName && (
            <span className="nd-meta" style={{ color: "var(--color-text)" }}>
              <span
                className="grid place-items-center w-[18px] h-[18px] rounded-full text-[9.5px] font-semibold"
                style={{ background: "var(--color-accent)", color: "var(--color-on-accent)" }}
              >
                {authorInitial}
              </span>
              <span className="font-medium">{authorName}</span>
            </span>
          )}
          {cloudLoggedIn ? (
            <WorkspacePicker
              value={draft.workspace_id}
              disabled={readOnly || !canMoveWorkspace}
              badge={
                <span
                  className="grid place-items-center w-[17px] h-[17px] rounded-[5px] text-[9px] font-semibold"
                  style={{ background: "var(--color-surface-raised)", color: "var(--color-text)" }}
                >
                  {wsInitial}
                </span>
              }
              onChange={async (workspaceId) => {
                if (!draft || readOnly || !canMoveWorkspace || workspaceId === draft.workspace_id) return;
                // A note moved out of the active workspace is no longer in any
                // list this view belongs to, so the view leaves with it.
                const leaving = workspaceId !== activeWorkspaceId;
                const name = myWorkspaces.find((w) => w.id === workspaceId)?.name;
                await flushSave().catch(warnSaveFailed);
                try {
                  await ipc.setNoteWorkspace(draft.id, workspaceId, name);
                } catch (e) {
                  useRecordingStore.getState().pushFlash(String(e));
                  return;
                }
                if (leaving) {
                  const dest = workspaceId ? (name ?? t`another workspace`) : t`Personal`;
                  const title = draft.title.trim();
                  navigate(backTo);
                  useRecordingStore
                    .getState()
                    .pushFlash(title ? t`Moved “${title}” to ${dest}` : t`Moved note to ${dest}`);
                } else {
                  // The backend drops the folder and client with the move.
                  setDraft({ ...draft, workspace_id: workspaceId, folder_id: null, client_id: null });
                }
                await refreshNotes();
              }}
            />
          ) : (
            draft.workspace_id && (
              <span className="nd-meta">
                <span
                  className="grid place-items-center w-[17px] h-[17px] rounded-[5px] text-[9px] font-semibold"
                  style={{ background: "var(--color-surface-raised)", color: "var(--color-text)" }}
                >
                  {wsInitial}
                </span>
                <span>{sharedWorkspace ?? t`your workspace`}</span>
              </span>
            )
          )}
          {draft.workspace_id && (isMine || draft.private) && (
            <NoteAccessPicker
              access={{ private: draft.private, shared_with: draft.shared_with ?? [] }}
              owner={draft.owner}
              editable={isMine}
              disabled={readOnly}
              onChange={async (access) => {
                if (!draft || readOnly || !isMine) return;
                const next = { ...draft, ...access };
                setDraft(next);
                await ipc.setNoteAccess(draft.id, access.private, access.shared_with);
                upsert(next);
              }}
            />
          )}
          <DatePicker
            value={draft.created_at}
            label={dateChip}
            disabled={readOnly}
            bounds={retentionDays > 0 ? () => redateBounds(retentionDays, draft.created_at, Date.now()) : null}
            onChange={async (createdAt) => {
              if (!draft || readOnly || createdAt === draft.created_at) return;
              const next = { ...draft, created_at: createdAt };
              setDraft(next);
              try {
                await ipc.setNoteDate(draft.id, createdAt);
                upsert(next);
              } catch (e) {
                setDraft((d) => (d ? { ...d, created_at: draft.created_at } : d));
                const error = String(e);
                useRecordingStore.getState().pushFlash(t`Couldn't change the date: ${error}`);
              }
            }}
          />
          {hasMeeting && <MeetingDetails key={draft.id} noteId={draft.id} noteTitle={draft.title} />}
          {managedBy && (
            <span className="nd-meta">
              <Trans>Managed by {managedBy}</Trans>
            </span>
          )}
          {retentionDays > 0 && <span className="nd-meta">{deletedAfter(retentionDays)}</span>}
          <FolderPicker
            value={draft.folder_id}
            onChange={async (folderId) => {
              if (!draft || readOnly) return;
              const next = { ...draft, folder_id: folderId };
              setDraft(next);
              await ipc.moveNote(draft.id, folderId);
              upsert(next);
            }}
          />
          <ClientPicker
            value={draft.client_id ?? null}
            onChange={async (clientId) => {
              if (!draft || readOnly) return;
              const next = { ...draft, client_id: clientId };
              setDraft(next);
              await ipc.setNoteClient(draft.id, clientId);
              upsert(next);
            }}
          />
          {recActive ? (
            <span className="nd-meta" style={{ color: "var(--color-record)", fontWeight: 500 }}>
              <span
                className={cn("w-[7px] h-[7px] rounded-full", !isPaused && "rec-dot")}
                style={{
                  background: isPaused ? "transparent" : "var(--color-record)",
                  border: isPaused ? "1.5px solid var(--color-record)" : undefined,
                }}
              />
              {isStarting
                ? t`Starting`
                : isPaused
                ? t`Paused`
                : isStopping
                ? t`Stopping`
                : isDiarizing
                ? t`Identifying speakers`
                : t`Recording`}
            </span>
          ) : draft.workspace_id ? (
            <span className="nd-meta" style={{ color: "var(--color-success)" }}>
              <CircleCheck size={14} strokeWidth={1.7} style={{ opacity: 1 }} />
              {notePending ? t`Syncing…` : t`Synced`}
            </span>
          ) : null}
          </div>
        </div>

        <div data-find-root="notes">
          <NoteEditor
            key={draft.id}
            initialHTML={initialBody}
            onChange={(html) => patch("body", html)}
            editable={!readOnly}
          />
        </div>

        <div className="mt-6 border-t border-[var(--color-line)] pt-3">
          <button
            onClick={async () => {
              const next = !historyOpen;
              setHistoryOpen(next);
              if (next) setRevisions(await ipc.noteRevisions(draft.id).catch(() => []));
            }}
            className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
          >
            <History size={13} strokeWidth={1.5} />
            <span>
              <Trans>Version history</Trans>
              {revisions.length ? ` · ${revisions.length}` : ""}
            </span>
          </button>
          {historyOpen && (
            <div className="mt-3 flex flex-col gap-0.5">
              {revisions.length === 0 ? (
                <div className="text-xs text-[var(--color-text-muted)]">
                  <Trans>No earlier versions yet.</Trans>
                </div>
              ) : (
                revisions.map((rev) => (
                  <div
                    key={rev.id}
                    className="flex items-center gap-3 text-xs px-2 py-1.5 rounded hover:bg-[var(--color-pill-hover)]"
                  >
                    <span className="text-[var(--color-text-muted)] tabular-nums min-w-32 shrink-0">
                      {new Date(rev.created_at).toLocaleString(intlLocale(), {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                    </span>
                    <span className="flex-1 truncate text-[var(--color-text)]">
                      {rev.title.trim() || t`Untitled`}
                    </span>
                    {!readOnly && (
                      <button
                        onClick={async () => {
                          const updated = await ipc.restoreNoteRevision(draft.id, rev.id);
                          setDraft(updated);
                          upsert(updated);
                          setRestoreNonce((n) => n + 1);
                          setRevisions(await ipc.noteRevisions(draft.id).catch(() => []));
                        }}
                        className="shrink-0 text-[var(--color-interactive)] hover:underline"
                      >
                        <Trans>Restore</Trans>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

          </div>
        </div>
        {!readOnly && (
          <RecordingBar noteId={draft.id} />
        )}
      </div>

      <aside
        style={{ width: panelOpen ? effectivePanelWidth : 0 }}
        className={cn(
          "shrink-0 flex flex-col overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] relative z-30",
          !resizing && "transition-[width,opacity] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]",
          panelOpen ? "opacity-100 ml-1.5" : "opacity-0 pointer-events-none",
        )}
        aria-hidden={!panelOpen}
      >
          {panelOpen && (
            <div
              onMouseDown={beginResize}
              title={t`Drag to resize`}
              className="group absolute left-0 top-0 bottom-0 z-40 w-2 cursor-col-resize"
            >
              <div className="absolute left-0 top-0 bottom-0 w-px bg-[var(--color-line-visible)] opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          )}
          {/* Tabs + close */}
          <div className="h-12 shrink-0 flex items-center gap-1 pl-2 pr-1.5 border-b border-[var(--color-line)]">
            <div className="flex-1 flex gap-1">
              <button
                type="button"
                onClick={() => setActiveTab("summary")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius)] text-[13px] font-medium transition-colors",
                  activeTab === "summary"
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]",
                )}
              >
                <FileText size={14} strokeWidth={1.6} />
                <Trans>Summary</Trans>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("transcript")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius)] text-[13px] font-medium transition-colors",
                  activeTab === "transcript"
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]",
                )}
              >
                <MessageSquare size={14} strokeWidth={1.6} />
                <Trans>Transcript</Trans>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("chat")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius)] text-[13px] font-medium transition-colors",
                  activeTab === "chat"
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]",
                )}
              >
                <MessageCircle size={14} strokeWidth={1.6} />
                <Trans>Chat</Trans>
              </button>
            </div>
            {activeTab === "chat" && chatControls?.targetKey === chatTargetKey && (
              <ChatHistoryControls controls={chatControls} />
            )}
            <button
              type="button"
              onClick={() => choosePanelOpen(false)}
              title={t`Close panel`}
              aria-label={t`Close panel`}
              className="nd-btn-icon"
            >
              <X size={16} strokeWidth={1.6} />
            </button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            {activeTab === "summary" ? (
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <PresetPicker
                    value={draft.summary_preset || "meeting"}
                    workspaceId={draft.workspace_id ?? ""}
                    onChange={(v) => patch("summary_preset", v)}
                  />
                  <SummaryProviderChip
                    value={draft.summary_provider}
                    globalDefault={globalProvider}
                    onChange={patchProvider}
                  />
                  <div className="ml-auto flex items-center gap-0.5">
                    {hasSummary && (
                      <CopyButton what="summary" getText={() => draft.summary} onCopied={() => reportCopied(audit, draft)} />
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => void runSummarize(draft.id, clearSummaryStream)}
                        title={t`Regenerate summary`}
                        aria-label={t`Regenerate summary`}
                        className="nd-btn-icon nd-btn-icon-sm"
                      >
                        <RefreshCw size={15} strokeWidth={1.6} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Live reasoning trace (local LLM only). Cloud OpenAI keeps
                    its chain-of-thought server-side, so the panel there would
                    be a permanent "waiting…" placeholder. */}
                {isLocalProvider && (thinkingStream.length > 0 || (isSummarizing && contentStream.length === 0)) && (
                  <div className="mb-5">
                    <button
                      type="button"
                      onClick={() => setThinkingExpanded((v) => !v)}
                      className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
                    >
                      <span>
                        {reasoningChars > 0
                          ? t`Reasoning · ${plural(reasoningChars, { one: "# char", other: "# chars" })}`
                          : isSummarizing
                            ? t`Reasoning · waiting for the model…`
                            : t`Reasoning`}
                      </span>
                      <span aria-hidden className="inline-block w-3 text-center">{thinkingExpanded ? "▾" : "▸"}</span>
                    </button>
                    {thinkingExpanded && thinkingStream.length > 0 && (
                      <div ref={reasoningRef} className="prose-reasoning mt-2 max-h-56 overflow-y-auto">
                        <Markdown source={thinkingStream} />
                      </div>
                    )}
                  </div>
                )}

                {summarySource ? (
                  <div data-find-root="summary" className="prose-summary text-sm leading-relaxed"><Markdown source={summarySource} /></div>
                ) : isSummarizing ? (
                  <SkeletonLines lines={5} />
                ) : (
                  <PanelEmpty
                    icon={<Sparkles size={22} strokeWidth={1.5} />}
                    text={
                      recActive
                        ? t`The summary is generated after you stop the recording.`
                        : t`No summary yet.`
                    }
                  />
                )}
              </div>
            ) : activeTab === "chat" ? (
              chatTarget && <ChatPanel target={chatTarget} onControls={handleChatControls} />
            ) : (
              <div className="flex-1 min-h-0 flex flex-col px-4 py-4">
                {hasTranscript ? (
                  <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 mb-1.5 shrink-0 min-w-0">
                    {cleanSwitch && (
                      <Segmented<TranscriptView>
                        label={t`Transcript version`}
                        size="sm"
                        value={transcriptView}
                        onChange={(v) => void writeSetting("transcript_view", v)}
                        options={[
                          { value: "clean", label: t({ message: "Clean", comment: "Transcript version: cleaned up" }) },
                          {
                            value: "verbatim",
                            label: t({ message: "Verbatim", comment: "Transcript version: word for word" }),
                          },
                        ]}
                      />
                    )}
                    <div className="ml-auto flex items-center gap-0.5 min-w-0">
                      <TranscriptSettings
                        summary={transcriptSummary}
                        languageCode={transcriptLanguageCode}
                        speakerCount={speakerLabelCount}
                        language={languagePicker}
                        speakers={speakersPicker}
                        rediarize={readOnly ? null : rediarize}
                        keepAudio={keepAudio}
                        retranscribe={
                          !readOnly && canRetranscribe
                            ? {
                                run: () => void runTranscribe(draft.id, "all"),
                                disabled: isTranscribing || recActive,
                              }
                            : null
                        }
                        cleanAgain={
                          canCleanAgain
                            ? { edited: cleanView?.edited ?? 0, run: () => requestClean(draft.id, "all") }
                            : null
                        }
                        diagnostics={devMode ? <DiagnosticsLinks noteId={draft.id} /> : null}
                      />
                      <CopyButton what="transcript" getText={copyableTranscript} onCopied={() => reportCopied(audit, draft)} />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 mb-4 shrink-0">
                    {languagePicker}
                    {speakersPicker}
                  </div>
                )}

                {(isRecording || isPaused) && <ListeningHeader noteId={draft.id} />}

                {hasTranscript ? (
                  <>
                    <div className="shrink-0">
                      <SpeakerLabels
                        transcript={draft.transcript}
                        readOnly={readOnly}
                        suggestions={speakerSuggestions}
                        readInvited={readNames}
                        otherNotesWithLabel={otherNotesWithLabel}
                        onRenameEverywhere={(oldLabel, newLabel) => {
                          if (readOnlyRef.current) return;
                          // This note included, through the same per-note path a
                          // single rename takes — one rewrite implementation, and
                          // `notes_update` pings the sync observer correctly.
                          // Undo comes free: `db::update_note` snapshots a
                          // revision on every transcript change.
                          void renameSpeakerAcrossNotes({
                            notes: notesForSweep,
                            oldLabel,
                            newLabel,
                            onRewritten: (noteId, transcript) => {
                              replaceTranscript(noteId, transcript);
                              // The open note's own draft, so the pills and the
                              // transcript view flip with everything else.
                              if (noteId === draft.id) {
                                setDraft((d) => (d ? { ...d, transcript } : d));
                                setTimeline((tl) =>
                                  tl.map((e) =>
                                    e.label === oldLabel ? { ...e, label: newLabel } : e,
                                  ),
                                );
                              }
                            },
                          }).then((outcome) => {
                            useRecordingStore
                              .getState()
                              .pushFlash(renameOutcomeMessage(outcome));
                          });
                        }}
                        onRename={(oldLabel, newLabel) => {
                          if (readOnlyRef.current) return;
                          patch("transcript", renameSpeakerInTranscript(draft.transcript, oldLabel, newLabel));
                          setTimeline((tl) =>
                            tl.map((e) => (e.label === oldLabel ? { ...e, label: newLabel } : e)),
                          );
                          ipc
                            .noteTimelineRename(draft.id, oldLabel, newLabel)
                            .then(() => {
                              // Re-upload the rewritten timelines for shared
                              // notes (#16); a no-op for Personal notes.
                              void ipc.uploadNoteSessions(draft.id);
                            })
                            .catch((err) => console.error("noteTimelineRename failed", err));
                        }}
                      />
                      {!readOnly && pendingTranscription && (
                        <p className="mb-2 text-xs text-[var(--color-text-muted)]">
                          {plural(pendingTakes, {
                            one: "One recording hasn't been transcribed yet.",
                            other: "# recordings haven't been transcribed yet.",
                          })}{" "}
                          <button
                            type="button"
                            onClick={() => void runTranscribe(draft.id, "pending")}
                            disabled={isTranscribing || recActive}
                            title={t`Transcribe the take that hasn't been transcribed yet, leaving the rest of this transcript alone.`}
                            className="nd-bare underline underline-offset-2 text-[var(--color-accent-text)] hover:text-[var(--color-text)] disabled:opacity-50"
                          >
                            <Trans>Transcribe</Trans>
                          </button>
                        </p>
                      )}
                      {cleanSwitch && (transcriptView === "clean" || !!cleaning) && (
                        <CleanStatus
                          words={cleanWords}
                          cleanedWords={cleanedWords}
                          stale={hasStaleTake(cleanView)}
                          cleaning={cleaning}
                          error={cleanError}
                          onClean={
                            readOnly || recActive || !cleanAvailable
                              ? undefined
                              : (request) => requestClean(draft.id, request)
                          }
                        />
                      )}
                      {rediarize.error && (
                        <p className="mb-2 text-xs text-[var(--color-danger)] break-all">{rediarize.error}</p>
                      )}
                    </div>
                    {/* The styled reader is driven by the timeline, not by the
                        audio: with keep_audio off (#24) the WAV is absent but
                        timeline.jsonl is still written, so speaker pills,
                        session dividers and rename all still work — the player
                        row is what disappears. */}
                    {transcriptReader === "view" ? (
                      // The turn list renders from the timeline alone, so any
                      // transcript text the timeline doesn't carry would simply
                      // not be drawn (#169). When repair-on-open couldn't
                      // account for the difference, show the whole transcript
                      // in the plain labelled reader: the same speaker dots,
                      // parsed out of the string, and nothing hidden. What is
                      // lost is playback highlighting and per-turn editing,
                      // both of which need the timeline this note is missing.
                      <div className={cn("flex flex-col", "min-h-0 flex-1")}>
                        <p className="nd-meta mb-2 shrink-0">
                          <Trans>
                            Part of this transcript has no recording timeline behind it, so playback highlighting
                            and per-turn editing are unavailable here.
                          </Trans>
                        </p>
                        <TranscriptView
                          transcript={draft.transcript}
                          onClick={() => {}}
                          disabled
                          disabledReason={transcriptLockReason}
                          fill
                          bottomAligned={transcriptLive}
                        />
                      </div>
                    ) : transcriptReader === "player" ? (
                      <TranscriptPlayer
                        noteId={draft.id}
                        timeline={timeline}
                        setTimeline={setTimeline}
                        sessions={sessions}
                        fallbackPlaybackUrl={playbackUrl}
                        audioAvailable={
                          !!playbackUrl || sessions.some((s) => s.hasPlayback)
                        }
                        keepAudio={keepAudio}
                        disabled={readOnly || recActive}
                        fill
                        bottomAligned={transcriptLive}
                        view={showsClean ? "clean" : "verbatim"}
                        cleanView={cleanView}
                        cleanPending={cleanPending}
                        onCleanEdit={editClean}
                      />
                    ) : (
                      <TranscriptEditor
                        value={draft.transcript}
                        onChange={onTranscriptChange}
                        disabled={readOnly || recActive}
                        disabledReason={transcriptLockReason}
                        fill
                        bottomAligned={transcriptLive}
                      />
                    )}
                    {isRecording && <SkeletonLines lines={2} className="mt-3 shrink-0" />}
                  </>
                ) : recActive || isTranscribing ? (
                  // A replay commits its text in one write at the end (#146),
                  // so there is nothing to stream in here. How far it has got
                  // is on the recording bar, where a stop reports it too.
                  <SkeletonLines lines={4} />
                ) : (
                  <PanelEmpty
                    icon={<MessageSquare size={22} strokeWidth={1.5} />}
                    text={
                      // #146: a note with recorded audio and no text is not the
                      // same empty as a note with nothing recorded, and telling
                      // the user to start a recording would be wrong advice —
                      // the meeting is already on disk.
                      pendingTranscription
                        ? t`This recording hasn't been transcribed yet.`
                        : t`No transcript yet.`
                    }
                    action={
                      // The same action the toolbar carries, on the surface
                      // that reports the gap — a user who opens the Transcript
                      // tab to find out why it's empty shouldn't have to be
                      // sent back to the toolbar. Same accessible name on both,
                      // deliberately: it is one action, not two.
                      //
                      // No busy state: this empty state gives way to the
                      // in-flight indicator, so `isTranscribing` is never true
                      // while the button is on screen. `recActive` can't be
                      // either, for the same reason.
                      pendingTranscription && !readOnly ? (
                        <button
                          type="button"
                          onClick={() => void runTranscribe(draft.id, "pending")}
                          className="nd-btn"
                          // Same vocabulary as re-transcribe's tooltip: the
                          // pickers above are what this run reads, and language
                          // is the setting most worth a second look before a
                          // deferred capture is finally sent to a provider.
                          title={t`Transcribe the recorded audio. Uses the language and speaker count above.`}
                        >
                          <FileText size={15} strokeWidth={1.6} />
                          <Trans>Transcribe</Trans>
                        </button>
                      ) : undefined
                    }
                  />
                )}

                {(isRecording || isPaused) && <LiveHint />}
              </div>
            )}
          </div>
        </aside>
    </div>
    </FindRowContext>
  );
}

// Live "listening" banner shown at the top of the Transcript tab while a
// recording is in flight. Mirrors the floating bar's status (mic/sys
// seconds, chunk count, elapsed) but in-context, so the panel reads as
// actively capturing even before the first words land. Self-subscribes to
// the recording store so the parent Note doesn't re-render on every
// diagnostic tick.
function ListeningHeader({ noteId }: { noteId: string }) {
  const { t } = useLingui();
  const diagReadout = (d: { micFrames: number; sysFrames: number; chunks: number }) => {
    const micWord = t({ message: "mic", comment: "Short for microphone, beside its level meter" });
    const sysWord = t({ message: "sys", comment: "Short for system audio, beside its level meter" });
    const micSeconds = (d.micFrames / 16000).toFixed(0);
    const sysSeconds = (d.sysFrames / 16000).toFixed(0);
    const chunkCount = plural(d.chunks, { one: "# chunk", other: "# chunks" });
    return t`${micWord} ${micSeconds}s · ${sysWord} ${sysSeconds}s · ${chunkCount}`;
  };
  const status = useRecordingStore((s) => s.status);
  const phase = status.noteId === noteId ? status.phase : "idle";
  const diag = useRecordingStore((s) => s.diag);
  const showDiag = !!diag && diag.noteId === noteId;
  const paused = phase === "paused";

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (phase !== "recording" && phase !== "paused") {
      setElapsed(0);
      return;
    }
    if (phase === "paused") return; // hold the timer while paused
    const start = Date.now() - elapsed * 1000;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 250);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <div className="shrink-0 mb-4 flex items-center gap-3 px-3 py-2.5 rounded-[var(--radius)] border border-[var(--color-line)] bg-[var(--color-surface-2)]">
      <span className="inline-flex items-center gap-[7px] shrink-0 text-[12.5px] font-semibold text-[var(--color-record)] whitespace-nowrap">
        <span className={cn("inline-block w-2 h-2 rounded-full bg-[var(--color-record)]", !paused && "rec-dot")} />
        {paused ? t`Paused` : t`Recording`}
      </span>
      {showDiag && (
        <span className="min-w-0 truncate text-[12px] text-[var(--color-text-muted)] tabular-nums">
          {diagReadout(diag)}
        </span>
      )}
      <span className="ml-auto shrink-0 text-[11px] text-[var(--color-text-disabled)] tabular-nums">{formatElapsed(elapsed)}</span>
    </div>
  );
}

// Footer note under the live transcript — sets the expectation that speaker
// labels only appear after the post-stop diarize pass (during recording the
// lines arrive plain, in capture order).
function LiveHint() {
  return (
    <div className="shrink-0 mt-3 flex items-center gap-1.5 text-[12px] text-[var(--color-text-muted)]">
      <Users size={13} strokeWidth={1.6} />
      <Trans>Speakers are identified when you stop.</Trans>
    </div>
  );
}

function formatElapsed(s: number) {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

// Note toolbar — back link, primary actions (Record / Summarize), the
// context-panel toggle, and an overflow menu. Replaces the old cryptic
// copy/refresh/more icon row. Record + Summarize appear only when idle
// (not readOnly); during a recording the floating bar takes over.
export function NoteToolbar({
  noteId,
  backTo,
  backLabel,
  readOnly,
  recActive,
  recordBlock,
  panelOpen,
  onTogglePanel,
  onSummarizeFailed,
  onRegenerateTitle,
  flushEdits,
  pendingTranscription,
  isTranscribing,
  sidebarCollapsed,
}: {
  noteId: string;
  backTo: string;
  backLabel: string;
  readOnly: boolean;
  recActive: boolean;
  recordBlock: string | null;
  panelOpen: boolean;
  onTogglePanel: () => void;
  // This note has a take captured with "Transcribe manually" on whose audio is
  // still on disk (#146). The action's presence is the only signal in v1 —
  // there is no per-take badge on the carousel.
  pendingTranscription: boolean;
  isTranscribing: boolean;
  // Summarize streams into the Summary panel, whose state lives in `Note` —
  // so a failure here has to reach up there to drop the partial response.
  onSummarizeFailed: () => void;
  // Regenerate title (#90). Owned by `Note` rather than run here: the busy
  // state belongs on the title box, not in a menu Radix closes on select.
  onRegenerateTitle: () => void;
  // Sends the note's queued edits and resolves once they're saved. Awaited by
  // every action here that reads the note back from the backend, so it never
  // works from an older copy than the one on screen.
  flushEdits: () => Promise<void>;
  sidebarCollapsed: boolean;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const removeLocal = useNotesStore((s) => s.removeLocal);
  const note = useNotesStore((s) => s.notes.find((n) => n.id === noteId));
  const isTitling = useRecordingStore((s) => !!s.titling[noteId]);
  // Regenerate title reads the notes, the transcript and the summary, so it is
  // offered once any of them has something to read — and not while a capture
  // or a deferred transcription is still changing the transcript, or while a
  // title is already being written.
  const hasTitleSource =
    !!note &&
    (htmlToText(note.body).trim() !== "" ||
      note.transcript.trim() !== "" ||
      note.summary.trim() !== "");
  const canRegenerateTitle = hasTitleSource && !isTitling && !recActive && !isTranscribing;
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  // Send to webhook (#213) sits beside Export in this menu, not in the bar: it
  // is opt-in, so a button would spend the bar's width on something most users
  // never turn on, and it is the same act as Export (a note leaving the app).
  // Inside the menu it is also gated on `readOnly` the way Export is.
  const webhookEnabled = useLiveSetting("webhook_enabled") === "true";
  const sendingToWebhook = useWebhookSends((s) => !!s.sending[noteId]);
  const [webhookOpen, setWebhookOpen] = useState(false);
  // Save audio (#224) is in this menu for the reason Export is: it is the note
  // leaving the app. Offered on every note, with the sheet saying why there is
  // nothing to save, rather than greyed here, where a menu item has no room for
  // a reason. Disabled while a capture or a replay may still be writing a take.
  const [audioOpen, setAudioOpen] = useState(false);
  const keepAudio = useLiveSetting("keep_audio") === "true";
  // The export sheet's team hint opens this. Deliberately NOT the same instance
  // as the read-only banner's in `Note` above: that one rescues the workspace a
  // note already belongs to and only exists when there is one, while the hint
  // only ever shows on Personal, where there is nothing to rescue.
  const [teamHintOpen, setTeamHintOpen] = useState(false);

  async function record() {
    // Pre-flight: don't start a doomed recording when the pipeline isn't
    // functional (same shared predicate as the nag chip + recap). Covers a
    // missing mic AND a missing/unconfigured STT path. A failed Record click
    // is an ERROR, not a confirmation: it goes through the persistent error
    // toast (which carries the Open Settings affordance), never a
    // 2.5-second flash — that read as "the button did nothing".
    try {
      const setup = await computeSetupStatus();
      if (!setup.pipelineReady) {
        const downloading = useDownloadStore.getState().active;
        const model = setup.stt.model;
        const provider = setup.stt.provider;
        const message = !setup.micGranted
          ? t`Can't record — microphone permission isn't granted yet. Grant it in Settings.`
          : setup.stt.kind === "local"
            ? downloading?.modelId === model
              ? t`Can't record yet — the transcription model (${model}) is still downloading. Try again when it finishes.`
              : t`Can't record — the selected transcription model (${model}) isn't downloaded. Download it in Settings → Transcription.`
            : t`Can't record — no API key stored for ${provider}. Add one in Settings → Transcription.`;
        // Sticky: this blocks the user's next action; auto-dismissing it
        // read as "the button did nothing".
        useRecordingStore.getState().pushError({ noteId, message, sticky: true, settings: true });
        return;
      }
    } catch {
      // If the predicate can't be computed, fall through and attempt the
      // recording — the backend still surfaces real failures as errors.
    }
    try {
      await ipc.recordingStart(noteId);
    } catch (e) {
      useRecordingStore.getState().pushError({ noteId, ...failure(e) });
    }
  }
  async function onDelete() {
    setMenuPos(null);
    await ipc.deleteNote(noteId);
    removeLocal(noteId);
    navigate(backTo);
  }
  function openMenu(e: React.MouseEvent<HTMLButtonElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    setMenuPos({ x: rect.right - 160, y: rect.bottom + 4 });
  }

  // How the row degrades when the body column gets narrow.
  //
  // `@container`, not a viewport breakpoint: this row's width is the BODY
  // COLUMN's, which shrinks as the user drags the context panel wider — so at a
  // fixed window size the same toolbar has to survive anywhere from ~320px to
  // full width. `.nd-btn` is `flex-shrink: 0; white-space: nowrap`
  // (globals.css) and rightly so — a label compressed into two clipped lines
  // would be worse than one that's hidden — so the row cannot absorb the
  // squeeze by shrinking. It gives way in three steps instead: the back label's
  // cap tightens, then the action labels drop and the buttons stand as their
  // icons, then the back label goes entirely. `title` / `aria-label` carry
  // every name a label stops showing.
  //
  // The thresholds are against the row's CONTENT box — `container-type:
  // inline-size` excludes padding — which is what makes one set of numbers
  // cover both sidebar states. A collapsed sidebar spends 104px of this row on
  // clearing the macOS traffic lights (`pl-[116px]` below), and because that is
  // padding it is already outside what the query compares. Getting this
  // backwards buys a set of thresholds that fire ~100px too early.
  //
  // Measured, not guessed: `?case=toolbar-*` in the mock harness sweeps
  // 300–900px in both themes and both sidebar states, and every band clears its
  // content by ≥6px. The floor is 275px of content, which `BODY_MIN` keeps out
  // of reach.
  const BACK_LABEL = "truncate max-w-[180px] @max-[630px]:max-w-[90px] @max-[380px]:hidden";
  const ACTION_LABEL = "@max-[570px]:hidden";

  return (
    <div data-tauri-drag-region className={cn("@container relative z-30 h-12 shrink-0 flex items-center gap-2 pr-3", sidebarCollapsed ? "pl-[116px]" : "pl-3")}>
      <Link
        to={backTo}
        className="no-drag inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1.5 rounded-[var(--radius)] text-[13px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-pill-hover)] transition-colors"
      >
        <ChevronLeft size={15} strokeWidth={1.6} />
        {/* First to give: a long folder name is the least load-bearing text in
            the row, and the chevron alone still reads as "back". */}
        <span className={BACK_LABEL}>{backLabel}</span>
      </Link>
      <div className="flex-1" />
      {!readOnly && !recActive && (
        <>
          <button
            onClick={record}
            disabled={!!recordBlock}
            className="no-drag nd-btn"
            title={recordBlock ?? t`Record (⌘R)`}
            aria-label={t`Record`}
          >
            <Circle size={10} fill="currentColor" strokeWidth={0} className="text-[var(--color-record)]" />
            <span className={ACTION_LABEL}>
              <Trans>Record</Trans>
            </span>
          </button>
          {(pendingTranscription || isTranscribing) && (
            <button
              onClick={() => void runTranscribe(noteId, "pending")}
              disabled={isTranscribing}
              className="no-drag nd-btn"
              title={t`Transcribe the recorded audio`}
              // The label is hidden below ACTION_LABEL's threshold, so the
              // accessible name has to come from here — and has to track the
              // state, or a run in flight reads as an idle button.
              aria-label={isTranscribing ? t`Transcribing…` : t`Transcribe`}
            >
              <FileText size={15} strokeWidth={1.6} />
              <span className={ACTION_LABEL}>
                {isTranscribing ? t`Transcribing…` : t`Transcribe`}
              </span>
            </button>
          )}
          <button
            onClick={() => void runSummarize(noteId, onSummarizeFailed)}
            className="no-drag nd-btn nd-btn-primary"
            title={t`Summarize`}
            aria-label={t`Summarize`}
          >
            <Sparkles size={15} strokeWidth={1.6} />
            <span className={ACTION_LABEL}>
              <Trans>Summarize</Trans>
            </span>
          </button>
        </>
      )}
      <button
        onClick={onTogglePanel}
        className={cn("no-drag nd-btn-icon", panelOpen && "is-active")}
        title={t`Toggle context panel`}
        aria-label={t`Toggle context panel`}
        aria-pressed={panelOpen}
      >
        <PanelRight size={16} strokeWidth={1.7} />
      </button>
      {!readOnly && (
        <button
          onClick={openMenu}
          className="no-drag nd-btn-icon"
          title={t({ message: "More", comment: "Button: opens the note's actions menu" })}
          aria-label={t({ message: "More", comment: "Button: opens the note's actions menu" })}
        >
          <MoreHorizontal size={16} strokeWidth={1.7} />
        </button>
      )}
      {menuPos && (
        <ContextMenu x={menuPos.x} y={menuPos.y} onClose={() => setMenuPos(null)}>
          {note && (
            <ContextMenuItem
              onClick={() => {
                setMenuPos(null);
                setExportOpen(true);
              }}
            >
              <Trans>Export…</Trans>
            </ContextMenuItem>
          )}
          {note && (
            <ContextMenuItem
              disabled={recActive || isTranscribing}
              onClick={() => {
                setMenuPos(null);
                setAudioOpen(true);
              }}
            >
              <Trans>Save audio…</Trans>
            </ContextMenuItem>
          )}
          {note && webhookEnabled && (
            <ContextMenuItem
              disabled={sendingToWebhook}
              onClick={() => {
                setMenuPos(null);
                setWebhookOpen(true);
              }}
            >
              {sendingToWebhook ? t`Sending to webhook…` : t`Send to webhook…`}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            disabled={!canRegenerateTitle}
            onClick={() => {
              setMenuPos(null);
              onRegenerateTitle();
            }}
          >
            <Trans>Regenerate title</Trans>
          </ContextMenuItem>
          <ContextMenuItem onClick={onDelete} danger>
            <Trans>Delete note</Trans>
          </ContextMenuItem>
        </ContextMenu>
      )}
      {note && (
        <ExportModal
          note={note}
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          flushEdits={flushEdits}
          onCreateTeam={() => setTeamHintOpen(true)}
        />
      )}
      {note && (
        <SaveAudioModal
          note={note}
          open={audioOpen}
          onClose={() => setAudioOpen(false)}
          keepAudio={keepAudio}
        />
      )}
      {note && (
        <SendToWebhookModal
          note={note}
          open={webhookOpen}
          onClose={() => setWebhookOpen(false)}
          flushEdits={flushEdits}
        />
      )}
      {/* Outside the ExportModal above on purpose: the hint closes that modal on
          its way here, which would take a sheet rendered inside it along. */}
      <NewWorkspaceModal
        open={teamHintOpen}
        onClose={() => setTeamHintOpen(false)}
        source="team_hint_export"
      />
    </div>
  );
}

// Centered empty-state for a panel tab (no summary / no transcript yet).
// `action` is for the case where the empty state can be resolved from here —
// the pane that reports the gap offering the control that closes it, rather
// than a sentence pointing at a button somewhere else.
//
// Exported for the `pnpm mock` harness: whether a button reads as an offer or
// as clutter under two lines of grey text is a layout question, and jsdom can't
// answer one.
export function PanelEmpty({
  icon,
  text,
  action,
}: {
  icon: React.ReactNode;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center text-center gap-3 px-6 py-12 text-[var(--color-text-muted)]">
      <span aria-hidden className="text-[var(--color-text-disabled)]">{icon}</span>
      <p className="text-[13px] leading-relaxed max-w-[240px]">{text}</p>
      {action}
    </div>
  );
}

// A chip-shaped picker for the Summary and Transcript panels: the trigger sizes
// to the SELECTED option (not the widest one, which is what a native <select>
// would do — WKWebView ignores `field-sizing: content`), and the choices come
// from the shared Menu (#114) rather than a system popup. Rows carry a
// checkmark on the active one, matching every other picker in the app.
//
// The trigger wears `nd-meta`, the same chip as the note meta bar's folder /
// client / workspace pickers — these were the app's only bordered picker chips
// (`.nd-ctl`, now deleted), which made two panels' worth of pickers read as a
// different kind of control from every other picker in the app. It takes the
// `is-filled` variant because this row is left-aligned with no metadata beside
// it: a transparent chip there reads as indented prose rather than a control.
export type CtlOption = {
  value: string;
  label: string;
  /** Draws a divider above this row (e.g. built-in presets vs. your own). */
  separatorBefore?: boolean;
};

function CtlSelect({
  icon,
  extra,
  label,
  value,
  onChange,
  title,
  options,
}: {
  icon: React.ReactNode;
  extra?: React.ReactNode;
  label: string;
  value: string;
  onChange: (v: string) => void;
  title?: string;
  options: CtlOption[];
}) {
  return (
    <Menu>
      <MenuTrigger className="nd-meta is-interactive is-filled" title={title} aria-label={title ?? label}>
        {icon}
        {extra}
        <span className="truncate" style={{ maxWidth: 160 }}>{label}</span>
        <ChevronDown size={12} strokeWidth={2} />
      </MenuTrigger>
      <MenuContent aria-label={title ?? label}>
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((o) => (
            <Fragment key={o.value}>
              {o.separatorBefore && <MenuSeparator />}
              <MenuRadioItem value={o.value}>
                <span className="truncate">{o.label}</span>
              </MenuRadioItem>
            </Fragment>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function DatePicker({
  value,
  label,
  disabled,
  bounds,
  onChange,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  /** The earliest and latest dates allowed, read when the picker opens; null
   *  for any date up to now. */
  bounds: (() => { min: number; max: number }) | null;
  onChange: (createdAt: number) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(() => startOfDay(value));
  const [month, setMonth] = useState(() => startOfDay(value));
  const [time, setTime] = useState("");
  const [range, setRange] = useState<{ min: number; max: number } | null>(null);
  const latest = range ? Math.min(range.max, Date.now()) : Date.now();
  const picked = withTime(day, time);
  const outside = picked !== null && (picked > latest || (range !== null && picked < range.min));
  const today = startOfDay(Date.now());
  const lastDay = startOfDay(latest);
  const firstDay = range ? startOfDay(range.min) : null;
  const atThisMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1) > lastDay;
  const grid = monthGrid(month.getFullYear(), month.getMonth());
  // A last week that is all next month is dead height.
  const days = grid[35].getMonth() === month.getMonth() ? grid : grid.slice(0, 35);
  const shiftMonth = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDay(startOfDay(value));
          setMonth(startOfDay(value));
          setTime(toTimeInput(value));
          setRange(bounds?.() ?? null);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="nd-meta is-interactive"
          disabled={disabled}
          aria-label={t`Date`}
          title={new Date(value).toLocaleString(intlLocale())}
        >
          <Calendar size={14} strokeWidth={1.7} />
          <span>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-4" maxHeight={520}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked === null || outside) return;
            // The picker has no seconds, so an untouched Save would still move the note.
            if (picked !== withTime(startOfDay(value), toTimeInput(value))) onChange(picked);
            setOpen(false);
          }}
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between pl-1">
              <span className="block text-sm font-medium text-[var(--color-text)] first-letter:uppercase">
                {month.toLocaleDateString(intlLocale(), { month: "long", year: "numeric" })}
              </span>
              <div className="flex items-center">
                <button type="button" className="nd-btn-icon nd-btn-icon-sm" aria-label={t`Previous month`} onClick={() => shiftMonth(-1)}>
                  <ChevronLeft size={15} strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  className={cn("nd-btn-icon nd-btn-icon-sm", atThisMonth && "invisible")}
                  aria-label={t`Next month`}
                  disabled={atThisMonth}
                  onClick={() => shiftMonth(1)}
                >
                  <ChevronRight size={15} strokeWidth={1.7} />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {days.slice(0, 7).map((d) => (
                <span key={`h${d.getDay()}`} className="h-7 grid place-items-center text-[11px] text-[var(--color-text-muted)]">
                  {d.toLocaleDateString(intlLocale(), { weekday: "narrow" })}
                </span>
              ))}
              {days.map((d) => {
                const selected = d.getTime() === day.getTime();
                const inMonth = d.getMonth() === month.getMonth();
                const isToday = d.getTime() === today.getTime();
                const unavailable = d.getTime() > lastDay.getTime() || (firstDay !== null && d.getTime() < firstDay.getTime());
                return (
                  <button
                    key={d.getTime()}
                    type="button"
                    disabled={unavailable}
                    aria-label={d.toLocaleDateString(intlLocale(), { dateStyle: "full" })}
                    aria-pressed={selected}
                    onClick={() => {
                      setDay(d);
                      if (!inMonth) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
                    }}
                    className={cn(
                      "h-8 rounded-md text-[13px] tabular-nums transition-colors",
                      unavailable
                        ? "opacity-30"
                        : selected
                          ? "bg-[var(--color-accent)] text-[var(--color-on-accent)] font-semibold cursor-pointer"
                          : "hover:bg-[var(--color-pill-hover)] cursor-pointer",
                      !selected && (inMonth ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] opacity-60"),
                      !selected && isToday && "font-semibold text-[var(--color-accent-text)]",
                    )}
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm text-[var(--color-text-muted)]">
            <Trans>Time</Trans>
            <span className="relative">
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-[104px] text-sm tabular-nums pl-2.5 pr-8 py-1 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] text-[var(--color-text)] focus:border-[var(--color-text-muted)] transition-colors [&::-webkit-calendar-picker-indicator]:hidden"
              />
              {/* WebKit draws no clock of its own and Chromium's can't be styled, so the field carries ours. */}
              <Clock
                size={14}
                strokeWidth={1.7}
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--color-icon)]"
              />
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="nd-btn" onClick={() => setOpen(false)}>
              <Trans>Cancel</Trans>
            </button>
            <button type="submit" className="nd-btn nd-btn-primary" disabled={picked === null || outside}>
              <Trans>Save</Trans>
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function startOfDay(ts: number): Date {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d;
}

function FolderPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (folderId: string | null) => void;
}) {
  const { t } = useLingui();
  const folders = useNotesStore((s) => s.folders);
  const upsertFolder = useNotesStore((s) => s.upsertFolder);
  const label = (value ? folders.find((f) => f.id === value)?.name : null) ?? t`No folder`;

  // Same shape as the Client picker below — a none row, the list, and inline
  // creation — so it's the same primitive (#114). It owns the whole chip so the
  // trigger's hit area matches the old full-chip transparent <select> overlay.
  return (
    <SelectablePopover
      ariaLabel={t`Folder`}
      trigger={
        <span className="nd-meta is-interactive">
          <Folder size={14} strokeWidth={1.6} />
          <span className="truncate" style={{ maxWidth: 150 }}>{label}</span>
        </span>
      }
      items={folders.map((f) => ({ id: f.id, label: f.name }))}
      activeId={value}
      onSelect={onChange}
      noneLabel={t`No folder`}
      createLabel={t`New folder`}
      createPlaceholder={t`Folder name`}
      onCreate={async (name) => {
        const folder = await ipc.createFolder(name);
        upsertFolder(folder);
        onChange(folder.id);
      }}
    />
  );
}

// Per-Note Client picker (issue #43).
// SelectablePopover primitive: assign / reassign / unassign plus full inline
// create / rename / delete — all Client management lives here (there's no
// browse-by-Client surface). Mirrors FolderPicker's placement but is richer,
// which is why it carries create/rename/delete where FolderPicker doesn't.
function ClientPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (clientId: string | null) => void;
}) {
  const { t } = useLingui();
  const clients = useNotesStore((s) => s.clients);
  const upsertClient = useNotesStore((s) => s.upsertClient);
  const removeClient = useNotesStore((s) => s.removeClient);
  const current = value ? clients.find((c) => c.id === value) : null;

  return (
    <SelectablePopover
      ariaLabel={t`Client`}
      trigger={
        <span className="nd-meta is-interactive">
          <Building2 size={14} strokeWidth={1.6} />
          <span className="truncate" style={{ maxWidth: 150 }}>
            {current?.name ?? t`No client`}
          </span>
          <ChevronDown size={12} strokeWidth={2} />
        </span>
      }
      items={clients.map((c) => ({ id: c.id, label: c.name }))}
      activeId={value}
      onSelect={onChange}
      noneLabel={t`No client`}
      createLabel={t`New client`}
      createPlaceholder={t`Client name`}
      onCreate={async (name) => {
        const client = await ipc.createClient(name);
        upsertClient(client);
        onChange(client.id);
      }}
      onRename={async (id, name) => {
        await ipc.renameClient(id, name);
        const existing = useNotesStore.getState().clients.find((c) => c.id === id);
        if (existing) upsertClient({ ...existing, name });
      }}
      onDelete={async (id) => {
        await ipc.deleteClient(id);
        removeClient(id);
        // If the deleted Client was this note's, reflect the un-tag locally
        // (the backend already un-tagged it during delete).
        if (value === id) onChange(null);
      }}
    />
  );
}

// Move a note between Personal (local-only) and any workspace you belong to.
// Only rendered when signed in (workspaces exist). "Personal" is the none row
// of the shared picker (#114); the chip's workspace-initial badge rides along
// inside the trigger so the whole chip stays clickable.
function WorkspacePicker({
  value,
  onChange,
  badge,
  disabled = false,
}: {
  value: string;
  onChange: (workspaceId: string) => void;
  badge: React.ReactNode;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const workspaces = useCloudStore((s) => s.status.workspaces);
  const label = value
    ? (workspaces.find((w) => w.id === value)?.name ?? t`Workspace`)
    : t`Personal (this device)`;

  // Locked: show the workspace as plain text rather than an editable dropdown.
  // Used when the current user isn't allowed to move this note (not its creator
  // and not a workspace admin) or the note is otherwise read-only.
  if (disabled) {
    return (
      <span
        className="nd-meta text-[var(--color-text-muted)]"
        title={t`Only the note’s creator or a workspace admin can move it to another workspace.`}
      >
        {badge}
        {value ? (workspaces.find((w) => w.id === value)?.name ?? t`a workspace`) : label}
      </span>
    );
  }
  return (
    <SelectablePopover
      ariaLabel={t`Workspace`}
      trigger={
        <span className="nd-meta is-interactive">
          {badge}
          <span className="truncate" style={{ maxWidth: 150 }}>{label}</span>
        </span>
      }
      items={workspaces.map((w) => ({ id: w.id, label: w.name }))}
      activeId={value || null}
      onSelect={(id) => onChange(id ?? "")}
      noneLabel={t`Personal (this device)`}
    />
  );
}

function PresetPicker({
  value,
  workspaceId,
  onChange,
}: {
  value: string;
  workspaceId: string;
  onChange: (v: string) => void;
}) {
  const { t } = useLingui();
  const [userPrompts, setUserPrompts] = useState<SummaryPrompt[]>([]);
  const orgVersion = useOrgContentVersion();
  const orgs = useOrgs();

  useEffect(() => {
    ipc.summaryPromptsList().then(setUserPrompts).catch(() => setUserPrompts([]));
  }, [orgVersion]);
  const options = templateOptions(userPrompts, workspaceId, orgs);

  // If the note's saved value points at a deleted user prompt, surface a
  // "(missing)" entry so the user notices and can re-pick. Without this
  // the dropdown would silently render the first option without changing
  // the underlying value.
  const valueIsMissingUserPrompt =
    value.startsWith("custom:") &&
    !userPrompts.some((p) => `custom:${p.id}` === value);

  const builtin = SUMMARY_PRESETS.find((p) => p.value === value);
  const customPrompt = userPrompts.find((p) => `custom:${p.id}` === value);
  const label = builtin
    ? presetLabel(builtin)
    : customPrompt
    ? customPrompt.name
    : value === "custom"
    ? t`Custom (legacy)`
    : value.startsWith("custom:")
    ? t`(deleted prompt)`
    : value;
  return (
    <CtlSelect
      icon={<FileText size={14} strokeWidth={1.6} />}
      label={label}
      value={value}
      onChange={onChange}
      title={t`Summary preset`}
      options={[
        ...options,
        // An organisation template this note already uses stays selectable
        // after it stops being offered in the note's workspace.
        ...(customPrompt && !options.some((o) => o.value === value) ? [{ value, label: customPrompt.name }] : []),
        ...(valueIsMissingUserPrompt ? [{ value, label: t`(deleted prompt)` }] : []),
        ...(value === "custom" ? [{ value: "custom", label: t`Custom (legacy)` }] : []),
      ]}
    />
  );
}

function LanguagePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useLingui();
  const current = LANGUAGES.find((l) => l.value === value);
  const languages = useLanguagesByName();
  return (
    <CtlSelect
      icon={<Languages size={14} strokeWidth={1.6} />}
      label={current ? languageOptionLabel(current) : value}
      value={value}
      onChange={onChange}
      title={t`Transcription language`}
      options={languages.map((l) => ({ value: l.value, label: languageOptionLabel(l) }))}
    />
  );
}

// Per-note speaker count hint. Sentinel value 0 = "Auto" (let the offline
// diarizer decide via VBx — default for fresh notes). Any positive integer
// pins the cluster count, which is the most reliable fix for dominant-
// speaker conversations where auto-detect collapses to 1 cluster. We expose
// 1–6 as concrete options; rare edge cases above that get truncated to 6.
//
// In remote-call mode the count is *total* including the user — the backend
// subtracts 1 for the `You:` label before passing to the diarizer.
function SpeakersPicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
}) {
  const { t } = useLingui();
  const selected = value ?? 0;
  const max = NEMOTRON_MAX_SPEAKERS;
  return (
    <CtlSelect
      icon={<Users size={14} strokeWidth={1.6} />}
      label={
        selected === 0
          ? t({ message: "Auto", comment: "Speaker count: let diarization decide" })
          : speakerCountLabel(selected)
      }
      value={String(selected)}
      onChange={(v) => {
        const n = parseInt(v, 10);
        onChange(n > 0 ? n : null);
      }}
      title={t`Expected speakers. Community-1 uses this count; Nemotron 3 counts up to ${max} by itself, and a note set above ${max} always uses Community-1.`}
      options={SPEAKER_COUNT_OPTIONS}
    />
  );
}

// Per-note summary provider — a simple Cloud / Local toggle. Defaults to the
// global Settings value when the note has no explicit choice (value === "").
// Each summary-capable provider's one-word name on the chip; which ones are
// offered comes from the registry.
const CHIP_LABEL: Record<SummaryProvider, OptionLabel> = {
  openai: msg({ message: "Cloud", comment: "Where a summary runs: a cloud provider" }),
  anthropic: "Claude",
  copilot: "Copilot",
  local: LOCAL_LABEL,
  custom: CUSTOM_LABEL,
};

function SummaryProviderChip({
  value,
  globalDefault,
  onChange,
}: {
  value: string;
  globalDefault: string;
  onChange: (v: string) => void;
}) {
  const { t } = useLingui();
  const effective = value.length > 0 ? value : globalDefault;
  const label = optionLabel(i18n, CHIP_LABEL[Object.hasOwn(CHIP_LABEL, effective) ? (effective as SummaryProvider) : "openai"]);
  return (
    <CtlSelect
      icon={<Cloud size={14} strokeWidth={1.6} />}
      label={label}
      value={effective}
      onChange={onChange}
      title={t`Where this note's summary runs`}
      options={SUMMARY_CAPABLE.map((id) => ({ value: id, label: optionLabel(i18n, CHIP_LABEL[id]) }))}
    />
  );
}

// Small copy-to-clipboard button rendered in a panel header — Summary and
// Transcript (#166) both use it, which is why the payload arrives as a
// closure rather than the component reaching for a field itself.
// 1.5s "Copied" feedback via a Check icon swap. stopPropagation keeps
// the click from reaching a header row that acts on clicks of its own.
function CopyButton({
  getText,
  what,
  onCopied,
}: {
  getText: () => string;
  what: "summary" | "transcript";
  onCopied?: () => void;
}) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  const name =
    what === "summary"
      ? copied
        ? t`Summary copied`
        : t`Copy Summary`
      : copied
        ? t`Transcript copied`
        : t`Copy Transcript`;
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        const text = getText();
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          onCopied?.();
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch (err) {
          console.warn("[note] clipboard write failed:", err);
        }
      }}
      title={name}
      aria-label={name}
      className="p-1.5 rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-pill-hover)] hover:text-[var(--color-text)] transition-colors"
    >
      {copied
        ? <Check size={16} strokeWidth={1.5} />
        : <Copy size={16} strokeWidth={1.5} />}
    </button>
  );
}

// Stable colour palette for speaker pills. Pulled from the design tokens so
// dark mode adapts automatically. The order is intentional: blue first
// because --color-interactive is the most "neutral" decorative colour we
// have; red (--color-speaker-4) last because the design language reserves it
// for "interrupt only" — a five-speaker meeting will still get red, but
// for the common 2–3 speaker case it stays out of the way.
// SPEAKER_COLORS / speakerColorMap / SpeakerLabels / SpeakerChip moved to
// ../components/SpeakerLabels (imported above) so the chip strip — now with
// the merge affordance (#23) — can be unit-tested in isolation.
// extractSpeakerLabels / renameSpeakerInTranscript live in ../lib/speakers.

export const TranscriptEditor = memo(function TranscriptEditor({
  value,
  onChange,
  disabled,
  disabledReason,
  fill,
  bottomAligned,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  disabledReason?: string;
  fill?: boolean;
  bottomAligned: boolean;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  // Auto-size the textarea on every keystroke. MUST be its own effect with
  // only `value` in deps — folding focus/setSelectionRange into the same
  // effect resets the cursor to the end every time the user types one
  // character (because the effect re-runs on each value change).
  useEffect(() => {
    if (!editing || fill) return;
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [editing, value, fill]);

  // Focus + park cursor at end ONLY on the editing-mode transition. No
  // `value` dependency — re-running this on each keystroke is what caused
  // the cursor to jump to the end after every typed character.
  // preventScroll keeps the viewport from yanking when the textarea takes
  // focus.
  useEffect(() => {
    if (!editing) return;
    const el = taRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, [editing]);

  // Force the styled-view path while a recording is in flight — we don't
  // want the user typing into a transcript that the backend is about to
  // replace via diarize.
  const showEditor = editing && !disabled;

  // Announce the mode change (#171). The controls are reachable and labelled,
  // but the *transition* was silent: activating `Edit` swapped the reader for
  // a textarea with nothing said about it. The region is rendered
  // unconditionally, outside the header, so the announcement survives the
  // header's contents being swapped out from under it — a live region that
  // mounts at the same moment as its text is not reliably read.
  // `null` on first render (and only then) keeps opening the panel silent:
  // the ref guard skips the effect's initial run, so nothing is announced
  // until an actual transition happens.
  const [announcement, setAnnouncement] = useState<"editing" | "done" | null>(null);
  const announcedOnce = useRef(false);
  useEffect(() => {
    if (!announcedOnce.current) {
      announcedOnce.current = true;
      return;
    }
    setAnnouncement(showEditor ? "editing" : "done");
  }, [showEditor]);

  // Persistent header slot (#168). Before this, entering edit mode was an
  // undocumented click on the body and leaving it was Escape or an outside
  // click — neither visible. The slot always occupies the same place: `Edit`
  // in view mode, `Editing` + `Done` while the textarea is open, so the mode
  // is stated rather than inferred from the speaker pills disappearing.
  // Nothing interactive is offered while `disabled` — a recording in flight,
  // or a teammate's read-only note — since on those there is no mode to enter
  // and an inert `Edit` would promise one. The row itself stays (#171): when
  // it vanished with its control, the transcript below jumped up as a
  // recording started and back down when it stopped. The placeholder carries
  // the control's own text so the line box matches exactly whatever the font
  // and size happen to be, rather than a min-height guess that drifts; it is
  // `aria-hidden` because there is nothing there to offer.
  const modeLink =
    "nd-bare text-xs text-[var(--color-text-muted)] underline hover:text-[var(--color-text)] shrink-0";
  const header = (
    <div
      data-testid="transcript-mode-header"
      className={cn("flex items-center justify-end gap-2 mb-2", fill && "shrink-0")}
    >
      {disabled ? (
        <span aria-hidden="true" className="invisible text-xs shrink-0">
          <Trans>Edit</Trans>
        </span>
      ) : showEditor ? (
        <>
          <span className="text-xs text-[var(--color-text-muted)]">
            <Trans>Editing</Trans>
          </span>
          <button
            type="button"
            // blur fires before the click would land, and the blur handler
            // exits edit mode — which unmounts this button mid-gesture. Keep
            // focus in the textarea by killing the mousedown default; the
            // click then reaches onClick as normal.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditing(false)}
            className={modeLink}
          >
            <Trans>Done</Trans>
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className={modeLink}>
          <Trans>Edit</Trans>
        </button>
      )}
    </div>
  );

  return (
    <div className={cn("flex flex-col", fill && "min-h-0 flex-1")}>
      <span data-testid="transcript-mode-live" className="sr-only" role="status" aria-live="polite">
        {announcement === "editing"
          ? t`Editing transcript`
          : announcement === "done"
            ? t`Transcript no longer editable`
            : ""}
      </span>
      {header}
      {showEditor ? (
        <textarea
          ref={taRef}
          aria-label={t`Transcript`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          // No `.nd-bare` (#168). That opt-out exists to strip the field
          // chrome when the surrounding Card is the surface — which is what
          // left this textarea borderless and indistinguishable from the
          // reader. The base `textarea` rule in globals.css already gives a
          // 1px border plus a focus border-colour shift, and being unlayered
          // it beats any Tailwind border utility we could ask for here, so
          // dropping the opt-out IS the focus border the issue asks for.
          className={cn(
            "w-full resize-none",
            READER_TEXT,
            fill && "flex-1 min-h-0 overflow-y-auto",
          )}
        />
      ) : (
        // TranscriptView owns its own scroll container so the virtualizer can
        // measure visible items. Bypass CollapsibleScroll here — its
        // bottomAligned + maxHeight role is taken over by TranscriptView's
        // built-in scroller.
        <TranscriptView
          transcript={value}
          onClick={() => {
            if (!disabled) setEditing(true);
          }}
          disabled={disabled}
          disabledReason={disabledReason}
          fill={fill}
          bottomAligned={bottomAligned}
        />
      )}
    </div>
  );
});

// Styled transcript reader. Each speaker line is a two-column flex row:
// a narrow gutter holding the coloured dot, then the words. Same shape
// as the playback view below, so the two readers line up.
//
// The dot lives *inside* the line box (`.nd-speaker-dot` at `left: 0`,
// positioned within the gutter column) rather than hanging in a negative
// margin: this view's scroll container clips anything at a negative x,
// because CSS resolves the other axis of a scroll container to `auto`.
// That is what made every dot here invisible. See globals.css.
//
// The label text itself ("Speaker 1: ") is dropped in read mode — the
// dot carries the identity, and the chip strip above names it. It used
// to be rendered as a transparent prefix so the wrap matched the
// textarea exactly, but at real label widths that reserved a blank
// hole the width of a name beside every dot. The names reappear when
// the user clicks into edit mode, which is the moment the raw text
// matters; a modest reflow between the two modes is the cheaper trade.
//
// The whole view is click-to-edit unless `disabled` (recording in
// flight). The dot's click bubbles up to enter edit mode too — its
// own purpose is purely visual / a hover affordance, since the rename
// UI lives in the chip strip above.
// Parse each transcript line once per transcript change. With long
// recordings (~3-5k lines), running the regex inside render on every
// parent re-render is a measurable bottleneck. Cache the parsed
// structure keyed by the transcript string instead.
type ParsedTranscriptLine =
  | { kind: "speaker"; lead: string; label: string; trimmedLabel: string; rest: string }
  | { kind: "plain"; text: string };

function parseTranscriptLines(transcript: string): ParsedTranscriptLine[] {
  return transcript.split("\n").map((line) => {
    const m = line.match(/^(\s*)([^:]{1,40}):\s(.*)$/);
    if (m) {
      const [, lead, label, rest] = m;
      return { kind: "speaker", lead, label, trimmedLabel: label.trim(), rest };
    }
    return { kind: "plain", text: line };
  });
}

/** The transcript's text, the same in every reader: Clean, Verbatim and the
 *  plain fallback. */
const READER_TEXT = "text-[15px] leading-[1.65] text-[var(--color-text)]";

/** Clean's and Verbatim's turns carry `px-2` for their hover card; the reader
 *  gives it back so their text lines up with the page. */
const READER_BLEED = "-mx-2";

/** A turn's speaker, above the words they said (#176).
 *
 * Shared by BOTH readers — `TranscriptPlayer` over a timeline and
 * `TranscriptView` over the text — because which one a note gets is not a
 * property of the note but of whether its timeline is on this machine, and a
 * teammate's note must not look like a different app. Written twice, the two
 * would drift; written once, they cannot.
 *
 * What each reader still supplies for itself is what it actually has: the
 * player's `dot` is a button that reassigns the turn and its `meta` is the
 * turn's position in its own take, while the fallback has plain text, so its
 * dot is inert and it has no time to show.
 */
function TurnTitle({
  dot,
  name,
  meta,
  trailing,
  className,
}: {
  dot: React.ReactNode;
  name: string;
  /** Small print beside the name — the player's take-local timestamp. */
  meta?: string;
  /** Pushed to the far end: the player's per-turn edit + delete (#170). */
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <div data-turn-title className={cn("flex items-center gap-1.5 mb-0.5", className)}>
      {/* The name's size, so the dot's `lh` is the name's line and not the
          transcript text's. */}
      <div className="relative w-3 shrink-0 self-stretch text-[13px]">{dot}</div>
      {/* `title` carries what the truncation stops showing — the panel is
          dragged as narrow as `PANEL_FLOOR`, where a real full name is clipped
          (measured: clipping starts around a 280px panel). Same rule the note
          toolbar follows for the labels it drops. */}
      <span className="text-[13px] font-semibold text-[var(--color-text)] truncate" title={name}>
        {name}
      </span>
      {meta && (
        <span data-find-skip className="text-[11px] text-[var(--color-text-disabled)] tabular-nums shrink-0">
          {meta}
        </span>
      )}
      {trailing && (
        <>
          <div className="flex-1" />
          {trailing}
        </>
      )}
    </div>
  );
}

/**
 * A row of `TranscriptView`. A known speaker's line is titled with their name
 * at the start of a run of their lines. Plain text has no session ids, so a
 * run is the label alone, where the player also splits on session; otherwise
 * the two readers must agree, since which one a note gets depends on whether
 * its timeline is on this machine.
 */
type ViewRow = { speaker: string | null; titled: boolean; text: string };

function viewRows(transcript: string): ViewRow[] {
  const labels = new Set(extractSpeakerLabels(transcript));
  const lines = parseTranscriptLines(transcript);
  return lines.map((line, i) => {
    if (line.kind !== "speaker") return { speaker: null, titled: false, text: line.text };
    if (!labels.has(line.trimmedLabel)) {
      return { speaker: null, titled: false, text: `${line.lead}${line.label}: ${line.rest}` };
    }
    const prev = lines[i - 1];
    const titled = !prev || prev.kind !== "speaker" || prev.trimmedLabel !== line.trimmedLabel;
    return { speaker: line.trimmedLabel, titled, text: line.rest };
  });
}

/** A reader's row as find counts it: its title, then its text. */
function findRowText(title: string | null, text: string): string {
  return title ? `${title}\n${text}` : text;
}

/** Which reader the Transcript tab draws: the player off the timeline, the
 *  plain reader when the timeline can't account for the transcript, or the
 *  editor when there is no timeline. */
type TranscriptReader = "player" | "view" | "editor";

/** The transcript as find counts it: row by row in the virtualized readers,
 *  and as `clean`'s paragraphs when the player shows those. */
function transcriptFindText(
  reader: TranscriptReader,
  transcript: string,
  timeline: TimelineEntry[],
  clean: CleanView | null,
): FindText {
  if (reader !== "player") {
    return viewRows(transcript).map((r) => findRowText(r.titled ? r.speaker : null, r.text));
  }
  if (clean) return cleanViewText(clean);
  return groupTimeline(timeline).map((g) =>
    findRowText(g.label || null, g.words.length > 0 ? g.words.map((w) => w.text).join(" ") : g.text),
  );
}

const TranscriptView = memo(function TranscriptView({
  transcript,
  onClick,
  disabled,
  // Named by the caller, because only the note knows which state the lock is
  // for: a recording, the tail still landing, or the diarize pass.
  disabledReason,
  fill,
  bottomAligned,
}: {
  transcript: string;
  onClick: () => void;
  disabled: boolean;
  disabledReason?: string;
  fill?: boolean;
  bottomAligned: boolean;
}) {
  const { t } = useLingui();
  const labels = useMemo(() => extractSpeakerLabels(transcript), [transcript]);
  const colors = useMemo(() => speakerColorMap(labels), [labels]);
  const rows = useMemo(() => viewRows(transcript), [transcript]);

  // Virtualize the line list. With long meetings the DOM grows to 3-5k
  // line nodes; even when memoized, the browser still spends layout +
  // paint time per scroll frame proportional to that node count. Render
  // only the visible window + a small buffer instead.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rangeExtractor = useFindRow((row) => virtualizer.scrollToIndex(row, { align: "center" }));
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    // Slightly higher than the rendered line-height so the first paint
    // is roughly correct; measureElement corrects after mount.
    estimateSize: () => 24,
    overscan: 12,
    rangeExtractor,
  });

  // Live recording: pin to the latest line so newly transcribed chunks
  // stay visible without manual scrolling. Equivalent to the old
  // `bottomAligned` flex-end trick, but expressed as a scrollToIndex.
  useEffect(() => {
    if (!bottomAligned || rows.length === 0) return;
    virtualizer.scrollToIndex(rows.length - 1, { align: "end" });
  }, [bottomAligned, rows.length, virtualizer]);

  return (
    <div
      ref={scrollRef}
      onClick={onClick}
      title={disabled ? (disabledReason ?? i18n._(LOCK_WHILE_RECORDING)) : t`Click to edit`}
      className={
        READER_TEXT + " overflow-y-auto " +
        (fill ? "flex-1 min-h-0 " : "") +
        (disabled ? "cursor-default" : "cursor-text")
      }
      style={fill ? undefined : { maxHeight: "14rem" }}
    >
      <div
        data-find-root="transcript"
        style={{
          height: virtualizer.getTotalSize(),
          position: "relative",
          width: "100%",
        }}
      >
        {virtualizer.getVirtualItems().map((vrow) => {
          const row = rows[vrow.index];
          return (
            <div
              key={vrow.key}
              data-index={vrow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vrow.start}px)`,
              }}
            >
              {row.speaker && row.titled && (
                <TurnTitle
                  name={row.speaker}
                  dot={
                    <span
                      className="nd-speaker-dot"
                      style={{ background: colors.get(row.speaker) }}
                      title={row.speaker}
                      // Decorative: the name is beside it, and this reader's
                      // dot is not a control.
                      aria-hidden
                    />
                  }
                  // `pt-`, not `mt-`: the virtualizer measures each row off
                  // its bounding box, which excludes margins.
                  className={vrow.index > 0 ? "pt-2" : undefined}
                />
              )}
              <div className="whitespace-pre-wrap">{row.text || " "}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

// Playback view. Renders the audio player and the timeline-driven
// transcript with active-turn highlighting. Each turn is its own button:
// click to seek + auto-play. The audio element is the source of truth
// for currentTime; we read it via timeupdate and pick the active turn
// by binary scan (timeline is small enough that linear is also fine).
//
// Edit mode: per-turn (#170), never the whole string. This view renders
// from the timeline, and `note.transcript` is a projection of it, so a
// textarea bound to that string wrote the derived copy and orphaned the
// source: the edit was invisible here (permanently, and across reopens)
// while summary, chat and embeddings read the edited text. Editing a turn
// now writes the timeline and the backend re-derives the transcript, the
// same path the label cycle and the chunk delete already take. The
// no-timeline reader (`TranscriptEditor`) keeps its whole-transcript
// textarea — with no timeline there is no second copy to orphan.
// Exported for unit tests (session-switch seek behaviour, BUG A/B).
export const TranscriptPlayer = memo(function TranscriptPlayer({
  noteId,
  timeline,
  setTimeline,
  sessions,
  fallbackPlaybackUrl,
  audioAvailable,
  keepAudio,
  disabled,
  fill,
  bottomAligned,
  view = "verbatim",
  cleanView = null,
  cleanPending = false,
  onCleanEdit,
}: {
  noteId: string;
  timeline: TimelineEntry[];
  setTimeline: React.Dispatch<React.SetStateAction<TimelineEntry[]>>;
  // Recording sessions (#16) in order. One <audio> element plays the
  // *active* session's playback.wav; the reader shows every session's text.
  sessions: NoteSession[];
  // Latest/legacy single-file playback URL, used when a session has no
  // resolvable per-session file yet (e.g. a downloaded workspace note).
  fallbackPlaybackUrl: string | null;
  // Whether anything is playable at all (#24). False for a note recorded (or
  // synced) while `keep_audio` was off: the timeline is on disk, the WAV isn't,
  // so the reader renders in full and the player is replaced by one line of
  // explanation. `keepAudio` is the current setting, and only picks which
  // explanation — pointing at a setting that is already on would be noise.
  audioAvailable: boolean;
  keepAudio: boolean;
  disabled: boolean;
  fill?: boolean;
  bottomAligned: boolean;
  // Clean (#217) shows the note's clean paragraphs (`cleanView`) in place of
  // the turns, with no player: it is a text to read and edit.
  view?: TranscriptView;
  cleanView?: CleanView | null;
  // A clean pass is running: in Clean, words it hasn't reached draw a
  // placeholder instead of their verbatim text.
  cleanPending?: boolean;
  onCleanEdit?: (sessionId: string, turnId: string, edit: CleanEdit) => Promise<void>;
}) {
  const { t } = useLingui();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Which session's audio is loaded in the player. Defaults to the first
  // session that has a playback file. Picking a recording in the player (or a word in another
  // session) switches it.
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    () => (sessions.find((s) => s.hasPlayback) ?? sessions[0])?.id ?? null,
  );
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  // Keep the active session valid as sessions load / change.
  useEffect(() => {
    if (sessions.length === 0) return;
    if (!sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId((sessions.find((s) => s.hasPlayback) ?? sessions[0]).id);
    }
  }, [sessions, activeSessionId]);

  // A seek (and optional resume) to apply once the freshly-swapped <audio>
  // source has loaded — how "switch session then seek-and-keep-playing"
  // survives the src change.
  const pendingSeekRef = useRef<{ ms: number; play: boolean } | null>(null);

  // Consume any queued seek against the already-loaded <audio>. Used both when
  // the src is about to reload (via loadeddata) and when it WON'T reload (same
  // resolved url) — in the latter case no loadeddata fires, so the seek must be
  // applied inline or it strands and later misfires on the next genuine swap
  // (BUG A/B). Guarded on readyState so we don't seek an element that has no
  // media yet; a not-yet-ready element still has loadeddata coming.
  function applyPendingSeek() {
    const pending = pendingSeekRef.current;
    const audio = audioRef.current;
    if (!pending || !audio) return;
    if (audio.readyState < 1 /* HAVE_METADATA */) return;
    pendingSeekRef.current = null;
    audio.currentTime = pending.ms / 1000;
    if (pending.play) audio.play().catch(() => {});
  }

  // Resolve the active session's playback.wav → tauri asset URL. Falls back
  // to the single-file URL for notes without per-session files.
  const [activeUrl, setActiveUrl] = useState<string | null>(fallbackPlaybackUrl);
  // Mirror of activeUrl so the resolver can tell whether the <audio> src is
  // actually about to change. When two sessions resolve to the SAME url (multiple
  // takes sharing legacy notes.audio, a downloaded workspace note, or a legacy /
  // unmatched-session timeline), setting the same src fires no loadeddata.
  const activeUrlRef = useRef<string | null>(fallbackPlaybackUrl);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let nextUrl: string | null;
      if (!activeSessionId) {
        nextUrl = fallbackPlaybackUrl;
      } else {
        const p = await ipc
          .noteSessionPlaybackPath(noteId, activeSessionId)
          .catch(() => null);
        if (cancelled) return;
        nextUrl = p ? convertFileSrc(p) : fallbackPlaybackUrl;
      }
      if (cancelled) return;
      const sameUrl = nextUrl === activeUrlRef.current;
      activeUrlRef.current = nextUrl;
      setActiveUrl(nextUrl);
      // If the src won't change, loadeddata won't fire — apply any queued seek
      // now against the already-loaded element instead of stranding it.
      if (sameUrl) applyPendingSeek();
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, noteId, fallbackPlaybackUrl]);
  const [isPlaying, setIsPlaying] = useState(false);
  // Topmost session divider currently in view — the player's recording when idle.
  const [topVisibleSessionId, setTopVisibleSessionId] = useState<string | null>(null);
  // The two derived states from playback position: which chunks
  // currently bracket currentTime (mic + sys can overlap, so this is a
  // set, not a single index) and which word inside each active chunk
  // is currently sounding. We deliberately do NOT store currentMs in
  // state: the rAF tick polls audio.currentTime and only calls
  // setState when one of these crosses a boundary. This bounds
  // re-render frequency to "transitions per second" (~5–10 Hz on
  // normal speech) instead of the rAF tick rate (60 Hz), so hundreds
  // of word DOM nodes don't get re-walked every frame.
  const [activeIdxs, setActiveIdxs] = useState<number[]>([]);
  const [activeWordByIdx, setActiveWordByIdx] = useState<Record<number, number>>({});
  // The chunk we follow with scrollIntoView. Picking the
  // most-recently-entered active chunk matches reading flow during
  // overlap: when a new line lights up, the viewport eases toward it
  // without losing the prior line's highlight.
  const [scrollAnchorIdx, setScrollAnchorIdx] = useState(-1);
  // Which turn is open for editing (#170), identified by its session and its
  // first constituent chunk — stable across the re-group that follows a commit,
  // unlike a group position. `null` is view mode.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Held in a ref so the rAF tick can read the latest timeline
  // without restarting. Updated on every timeline change.
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const clean = view === "clean" && !!cleanView;
  useEffect(() => {
    if (clean) audioRef.current?.pause();
  }, [clean]);

  const labels = useMemo(
    () => Array.from(new Set(timeline.map((e) => e.label).filter(Boolean))),
    [timeline],
  );
  const colors = useMemo(() => speakerColorMap(labels), [labels]);

  // Collapse consecutive same-speaker timeline entries into a single
  // rendered "turn". The DB transcript already merges them — the
  // playback view used to render one row per timeline entry, which
  // produced fragments like "Duer sjef? Er" / "sjefen?" / "Askep ..."
  // as three separate blue bullets even though they're one Speaker 1
  // paragraph in the saved transcript. Grouping at render time keeps
  // per-chunk audio anchors (each constituent chunk's words stay
  // distinct for karaoke highlight and click-to-seek) while showing
  // one bullet per speaker turn.
  //
  // `indices` references back into `timeline` so the per-chunk IPCs
  // (label cycle, delete) still operate on the underlying chunks.
  // `wordCountByChunk` lets the active-word highlight map an
  // (active chunk index, active word index in that chunk) pair to a
  // single position in the flattened `words` array. Groups break at
  // session boundaries too, so each carries its session identity and a
  // divider anchor (#16).
  const groups = useMemo(() => groupTimeline(timeline), [timeline]);
  const sessionById = useMemo(() => {
    const m = new Map<string, NoteSession>();
    sessions.forEach((s) => m.set(s.id, s));
    return m;
  }, [sessions]);
  // The player's recording: the playhead's session while playing, else the
  // topmost divider in view (idle scroll orientation).
  const activePillId = resolveActivePill({
    playing: isPlaying,
    playheadSessionId: activeSessionId,
    topVisibleSessionId,
    sessions,
  });

  const chunkToGroup = useMemo(() => {
    const m = new Map<number, number>();
    groups.forEach((g, gi) => g.indices.forEach((ci) => m.set(ci, gi)));
    return m;
  }, [groups]);

  // Virtualize the chunk rows. Each row also embeds N word <span>s; for
  // long meetings the total DOM cost is multiplicative (chunks × words)
  // and dominates scroll/paint frames. Virtualizing collapses it to the
  // visible window plus a small overscan buffer.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rangeExtractor = useFindRow((row) => virtualizer.scrollToIndex(row, { align: "center" }));
  const virtualizer = useVirtualizer({
    count: groups.length,
    getScrollElement: () => scrollRef.current,
    // Turns vary in height by word count; estimate is a typical
    // single-line turn, measureElement corrects after mount.
    estimateSize: () => 32,
    overscan: 8,
    rangeExtractor,
  });

  useEffect(() => {
    if (scrollAnchorIdx < 0) return;
    // The rAF tick still tracks anchor by chunk index (the underlying
    // playback unit). Translate to the visible group index so the
    // virtualizer scrolls to the right row.
    const groupIdx = chunkToGroup.get(scrollAnchorIdx);
    if (groupIdx === undefined) return;
    virtualizer.scrollToIndex(groupIdx, { align: "auto" });
  }, [scrollAnchorIdx, virtualizer, chunkToGroup]);

  // Live recording / live diarize: keep the latest turn visible.
  useEffect(() => {
    if (!bottomAligned || groups.length === 0) return;
    virtualizer.scrollToIndex(groups.length - 1, { align: "end" });
  }, [bottomAligned, groups.length, virtualizer]);

  // rAF-driven active-position tracker. Compute the active set fresh
  // each tick but only call setState when something actually changes,
  // so steady-state re-renders stay at "transitions per second" (~5–10
  // Hz) instead of the rAF tick rate (60 Hz). The previous version
  // tracked a single activeIdx and skipped past overlapping mic+sys
  // chunks: the picker greedily took whichever chunk had the latest
  // start_ms ≤ currentTime, so a mic interjection mid-sentence
  // abandoned the still-playing sys line for the rest of its words.
  // Now: any chunk whose [start_ms, end_ms] brackets currentTime is
  // "active", and overlapping chunks all stay lit while their audio
  // is still in the merged playback.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let raf = 0;
    let stopped = false;
    let lastIdxsKey = "";
    let lastWordsKey = "";
    let lastAnchor = -1;

    const computeAndSync = () => {
      const tl = timelineRef.current;
      const ms = audio.currentTime * 1000;
      const idxs: number[] = [];
      const wordsByIdx: Record<number, number> = {};
      let anchor = -1;
      let anchorStart = -1;
      // Timeline is sorted by start_ms but spans can overlap, so we
      // can't break out of the loop early on the first start_ms > ms
      // — a later chunk on the other source might already have ended.
      // O(n) per tick; n is one entry per ~5–15 s chunk, so even a
      // 2-hour recording is < 1500 entries. Cheap.
      const active = activeSessionIdRef.current;
      for (let i = 0; i < tl.length; i++) {
        const e = tl[i];
        // Karaoke/seek only track the session whose playback.wav is loaded.
        // Other sessions' text still renders (reader fix) — it just never
        // lights up, and its local times (which restart at 0) never match
        // this playhead. Skip before the sorted-break so an earlier
        // session's entries don't stop the scan prematurely.
        if (active !== null && e.sessionId !== active) continue;
        if (e.startMs > ms) break;
        if (e.endMs < ms) continue;
        idxs.push(i);
        // Closest start_ms ≤ ms wins the scroll anchor — visually
        // matches what the user just heard begin.
        if (e.startMs > anchorStart) {
          anchorStart = e.startMs;
          anchor = i;
        }
        const ws = e.words;
        if (ws && ws.length > 0) {
          let wi = -1;
          for (let j = 0; j < ws.length; j++) {
            if (ws[j].start_ms <= ms) wi = j;
            else break;
          }
          if (wi >= 0) wordsByIdx[i] = wi;
        }
      }
      const idxsKey = idxs.join(",");
      // Stable key: sort by chunk idx so the same {idx: word} map
      // serialises identically regardless of insertion order. Cheap
      // for the small handful of active chunks at any moment (1–3).
      const wordsKey = Object.keys(wordsByIdx)
        .map(Number)
        .sort((a, b) => a - b)
        .map((k) => `${k}:${wordsByIdx[k]}`)
        .join(",");
      if (idxsKey !== lastIdxsKey) {
        lastIdxsKey = idxsKey;
        setActiveIdxs(idxs);
      }
      if (wordsKey !== lastWordsKey) {
        lastWordsKey = wordsKey;
        setActiveWordByIdx(wordsByIdx);
      }
      if (anchor !== lastAnchor) {
        lastAnchor = anchor;
        setScrollAnchorIdx(anchor);
      }
    };

    const tick = () => {
      if (stopped) return;
      computeAndSync();
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      setIsPlaying(true);
      if (raf) return;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      setIsPlaying(false);
      cancelAnimationFrame(raf);
      raf = 0;
      computeAndSync();
    };
    // When the source swaps to a newly-selected session, apply any pending
    // seek (and resume) once the new audio is ready. This is how picking a
    // recording / a cross-session word click seeks-and-keeps-playing across
    // the src change.
    const onLoaded = () => {
      applyPendingSeek();
      computeAndSync();
    };
    audio.addEventListener("play", start);
    audio.addEventListener("playing", start);
    audio.addEventListener("pause", stop);
    audio.addEventListener("ended", stop);
    audio.addEventListener("seeked", computeAndSync);
    audio.addEventListener("loadeddata", onLoaded);
    computeAndSync();
    if (!audio.paused) start();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      audio.removeEventListener("play", start);
      audio.removeEventListener("playing", start);
      audio.removeEventListener("pause", stop);
      audio.removeEventListener("ended", stop);
      audio.removeEventListener("seeked", computeAndSync);
      audio.removeEventListener("loadeddata", onLoaded);
    };
  }, []);

  // Focus the open turn's textarea and park the cursor at the end. Keyed on
  // which turn is open, NOT on its text — an `editText` dependency would send
  // the cursor to the end after every keystroke.
  useEffect(() => {
    if (!editingKey) return;
    const el = taRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, [editingKey]);

  // Grow the open textarea with its content. Separate from the focus effect
  // above precisely because this one must re-run on every keystroke: `rows={1}`
  // plus `resize-none` would otherwise clip a turn the user types past.
  useEffect(() => {
    if (!editingKey) return;
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [editingKey, editText]);

  // Seek to a millisecond offset within a given session. When it's the
  // already-loaded session, seek + play inline; otherwise swap the source to
  // that session and apply the seek once it loads. Clicking a word/line
  // always starts playback (matches the pre-session behaviour).
  function seekInSession(sessionId: string, ms: number) {
    if (sessionId === activeSessionIdRef.current) {
      const a = audioRef.current;
      if (!a) return;
      a.currentTime = ms / 1000;
      a.play().catch(() => {});
      return;
    }
    pendingSeekRef.current = { ms, play: true };
    setActiveSessionId(sessionId);
  }

  // Pick a recording in the player: scroll its first turn to the top and
  // seek the player to its start, keeping the current play state
  // (seek-and-keep-playing). Read-only carousel — no delete in v1.
  function selectSession(sessionId: string) {
    const groupIdx = groups.findIndex((g) => g.sessionId === sessionId);
    if (groupIdx >= 0) virtualizer.scrollToIndex(groupIdx, { align: "start" });
    setTopVisibleSessionId(sessionId);
    if (sessionId === activeSessionIdRef.current) {
      const a = audioRef.current;
      if (a) a.currentTime = 0;
      return;
    }
    const wasPlaying = audioRef.current ? !audioRef.current.paused : false;
    pendingSeekRef.current = { ms: 0, play: wasPlaying };
    setActiveSessionId(sessionId);
  }

  // Idle active-pill tracking: on scroll, find the topmost rendered turn and
  // adopt its session so the player's recording follows the reader (#16).
  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const st = el.scrollTop;
    const items = virtualizer.getVirtualItems();
    const vis = items.find((it) => it.start + it.size > st) ?? items[0];
    if (vis) {
      const sid = groups[vis.index]?.sessionId;
      if (sid) setTopVisibleSessionId(sid);
    }
  }

  // Drop a single chunk row. Used to remove off-topic content the
  // mic / sys captured (unrelated speech, mis-attributed leak, etc.)
  // without re-recording. Optimistic local update so the row
  // disappears instantly, then the IPC rebuilds note.transcript
  // from the surviving entries.
  async function deleteGroup(g: { indices: number[] }) {
    if (disabled) return;
    const set = new Set(g.indices);
    // Map each merged-timeline index to its (session, local chunk index) so
    // the edit routes to the right session file. A group is single-session,
    // so delete highest local index first — each backend delete shifts the
    // remaining indices in that file.
    const targets = g.indices
      .map((ci) => ({ sessionId: timeline[ci]?.sessionId, chunkIdx: timeline[ci]?.chunkIdx }))
      .filter((x): x is { sessionId: string; chunkIdx: number } => x.sessionId != null)
      .sort((a, b) => b.chunkIdx - a.chunkIdx);
    setTimeline((tl) => tl.filter((_, i) => !set.has(i)));
    for (const target of targets) {
      try {
        await ipc.noteTimelineDeleteChunk(noteId, target.sessionId, target.chunkIdx);
      } catch (err) {
        console.error("noteTimelineDeleteChunk failed", err);
      }
    }
    // Push the rewritten session timelines to the workspace (#16); Personal
    // notes short-circuit in the backend.
    void ipc.uploadNoteSessions(noteId);
    useRecordingStore
      .getState()
      .pushFlash(g.indices.length === 1 ? t`Line deleted` : t`Turn deleted`);
  }

  // Click a turn's speaker dot to cycle the whole turn to the next
  // known speaker. The set of known speakers is whatever currently
  // appears in the timeline, so after a re-diarize gives the user a
  // couple of base speakers, they can rename one in the chip strip
  // and then cycle whole turns onto it.
  async function cycleGroupLabel(g: { label: string; indices: number[] }) {
    if (disabled) return;
    const labels = Array.from(new Set(timeline.map((e) => e.label).filter(Boolean)));
    if (labels.length < 2) return;
    const at = labels.indexOf(g.label);
    const next = labels[(at + 1) % labels.length] ?? labels[0];
    if (next === g.label) return;
    const set = new Set(g.indices);
    const targets = g.indices
      .map((ci) => ({ sessionId: timeline[ci]?.sessionId, chunkIdx: timeline[ci]?.chunkIdx }))
      .filter((x): x is { sessionId: string; chunkIdx: number } => x.sessionId != null);
    setTimeline((tl) =>
      tl.map((e, i) => (set.has(i) ? { ...e, label: next } : e)),
    );
    for (const target of targets) {
      try {
        await ipc.noteTimelineSetChunkLabel(noteId, target.sessionId, target.chunkIdx, next);
      } catch (err) {
        console.error("noteTimelineSetChunkLabel failed", err);
      }
    }
    // Sync the relabelled session timelines (#16); no-op for Personal notes.
    void ipc.uploadNoteSessions(noteId);
  }

  // Rewrite one turn's text (#170). The edit lands in the timeline — the
  // source the reader renders from — and the backend re-derives
  // `note.transcript` from every session's timeline, so the two can't drift.
  // Word timings on this turn are dropped: they describe the words that were
  // there. The turn's bounds survive, so it still highlights during playback;
  // only per-word karaoke is lost, on this turn alone.
  async function commitGroupText(g: TimelineGroup, next: string) {
    const text = next.trim().replace(/\s+/g, " ");
    setEditingKey(null);
    if (!text || text === g.text.trim()) return;
    const sessionId = timeline[g.indices[0]]?.sessionId;
    if (sessionId == null) return;
    const chunkIdxs = g.indices
      .map((ci) => timeline[ci]?.chunkIdx)
      .filter((ci): ci is number => ci != null);
    if (chunkIdxs.length === 0) return;
    const lowest = Math.min(...g.indices);
    // Optimistic: mirror exactly what the backend does to the file, so the
    // reader shows the edit before `transcript_replaced` comes back.
    setTimeline((tl) =>
      tl.map((e, i) =>
        i === lowest
          ? { ...e, text, words: [] }
          : g.indices.includes(i)
            ? { ...e, text: "", words: [] }
            : e,
      ),
    );
    try {
      await ipc.noteTimelineSetChunkText(noteId, sessionId, chunkIdxs, text);
    } catch (err) {
      console.error("noteTimelineSetChunkText failed", err);
    }
    // Push the rewritten session timeline to the workspace (#16), or a
    // teammate keeps the pre-edit text; Personal notes short-circuit.
    void ipc.uploadNoteSessions(noteId);
  }

  return (
    <div className={fill ? "flex flex-col min-h-0 flex-1" : undefined}>
      {/* Mounted in Clean too, only out of sight: the playback listeners are
          bound to this element once, on mount. */}
      {audioAvailable && (
        <audio
          ref={audioRef}
          src={activeUrl ?? undefined}
          // preload="auto" so the whole WAV streams in up-front and
          // every subsequent seek is in-memory. With "metadata" each
          // user click triggered a range-request through Tauri's
          // asset protocol; rapid clicking flooded I/O and on at
          // least one user's machine made the whole system lag.
          preload="auto"
          // Lets the volume boost read the samples; the asset protocol answers CORS.
          crossOrigin="anonymous"
          onPlay={(e) => resumePlaybackVolume(e.currentTarget)}
          hidden
        />
      )}
      {clean && cleanView ? (
        <div
          data-find-root="transcript"
          className={cn(
            READER_TEXT,
            READER_BLEED,
            "overflow-y-auto",
            fill && "flex-1 min-h-0",
          )}
          style={fill ? undefined : { maxHeight: "14rem" }}
        >
          <CleanParagraphs
            view={cleanView}
            sessions={sessions}
            colors={colors}
            speakers={labels}
            pending={cleanPending}
            disabled={disabled || !onCleanEdit}
            onEdit={onCleanEdit}
          />
        </div>
      ) : (
      <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn(
            READER_TEXT,
            READER_BLEED,
            "overflow-y-auto",
            fill && "flex-1 min-h-0",
          )}
          style={fill ? undefined : { maxHeight: "14rem" }}
        >
        <div
          ref={containerRef}
          data-find-root="transcript"
          style={{
            height: virtualizer.getTotalSize(),
            position: "relative",
            width: "100%",
          }}
        >
          {(() => {
            const activeChunkSet = new Set(activeIdxs);
            const labelCount = new Set(
              timeline.map((e) => e.label).filter(Boolean),
            ).size;
            return virtualizer.getVirtualItems().map((vrow) => {
            const gi = vrow.index;
            const g = groups[gi];
            // A turn is active when any of its constituent chunks is.
            // Mic + sys overlap with the same label is rare after the
            // bridge, but we still want both to count.
            const isActive = g.indices.some((ci) => activeChunkSet.has(ci));
            const color = g.label ? colors.get(g.label) : undefined;
            const cyclable = labelCount >= 2 && !!g.label;
            // Identity of the turn for edit mode (#170): session + first
            // constituent chunk, so it survives the re-group after a commit.
            const groupKey = `${g.sessionId}:${g.indices[0]}`;
            const isEditingGroup = editingKey === groupKey && !disabled;
            // Map the (chunk idx, word idx within chunk) pair the rAF
            // tick tracks into the flattened position in g.words. Each
            // chunk contributes wordCountByChunk[k] words; sum prior
            // contributions to find the offset of the active chunk
            // inside the group, then add its in-chunk active word
            // index. A single audio position can light up at most one
            // word per active chunk; with non-overlapping turns this is
            // exactly one word in the group.
            const activeFlatIdxs = new Set<number>();
            if (isActive) {
              let offset = 0;
              for (let k = 0; k < g.indices.length; k++) {
                const ci = g.indices[k];
                if (activeChunkSet.has(ci)) {
                  const w = activeWordByIdx[ci];
                  if (w !== undefined && w >= 0) {
                    activeFlatIdxs.add(offset + w);
                  }
                }
                offset += g.wordCountByChunk[k];
              }
            }
            const wordsNode = g.words.length > 0 && (
              <div className="flex-1 nd-bare cursor-text">
                {g.words.map((w, wi) => {
                  const wordActive = activeFlatIdxs.has(wi);
                  return (
                    <span
                      key={wi}
                      onClick={(e) => {
                        e.stopPropagation();
                        seekInSession(g.sessionId, w.start_ms);
                      }}
                      className={
                        "nd-word " + (wordActive ? "nd-word-active" : "")
                      }
                    >
                      {w.text}
                    </span>
                  );
                }).reduce<React.ReactNode[]>((acc, node, i) => {
                  // Flatten with explicit space text nodes so words
                  // render with consistent spacing regardless of
                  // browser text-rendering quirks. Skip the leading
                  // space before the first word.
                  if (i > 0) acc.push(" ");
                  acc.push(node);
                  return acc;
                }, [])}
              </div>
            );
            const body = (
              <>
                {isEditingGroup ? (
                  // Per-turn edit (#170). One textarea over this turn's text,
                  // committing into the timeline. Enter commits — a turn is one
                  // transcript line, so a newline inside it has nothing to
                  // mean. Blur commits too; Escape discards.
                  <textarea
                    ref={taRef}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onBlur={() => void commitGroupText(g, editText)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setEditingKey(null);
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        void commitGroupText(g, editText);
                      }
                    }}
                    rows={1}
                    aria-label={t`Edit this turn`}
                    // `w-full` AND `flex-1`: a titled turn's body is a block
                    // child of the row, where `flex-1` is inert and a textarea
                    // falls back to its ~20-column intrinsic width (measured:
                    // 188px inside a 388px row). An unlabelled turn still puts
                    // it in a flex row, where `flex-1` governs. jsdom has no
                    // layout, so only the harness can see this.
                    className="w-full flex-1 resize-none bg-transparent"
                  />
                ) : wordsNode ? (
                  wordsNode
                ) : (
                  <button
                    type="button"
                    onClick={() => seekInSession(g.sessionId, g.startMs)}
                    title={t`Click to play from here`}
                    // `w-full` for the same reason as the textarea above: a
                    // button shrink-wraps its text outside a flex row.
                    className="text-left w-full flex-1 nd-bare cursor-text"
                  >
                    {g.text}
                  </button>
                )}
              </>
            );
            // Pencil + delete, defined once and placed by whether the turn
            // has a title to hang them on (#176).
            // Whether this turn has a name to hang a title — and therefore a
            // title line for its actions to sit on.
            const titled = !!g.label && !!color;
            const speaker = g.label;
            const actions = (
              <>
                {!disabled && !isEditingGroup && (
                  <button
                    type="button"
                    // mousedown with the default prevented, not click: an open
                    // textarea's blur would otherwise re-render this row out
                    // from under the click. The cost is that the open turn
                    // never blurs, so this handler has to commit it — dropping
                    // it here would silently discard a typed edit.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const open =
                        editingKey && editingKey !== groupKey
                          ? groups.find(
                              (x) => `${x.sessionId}:${x.indices[0]}` === editingKey,
                            )
                          : undefined;
                      if (open) void commitGroupText(open, editText);
                      setEditText(g.text);
                      setEditingKey(groupKey);
                    }}
                    title={t`Edit this turn`}
                    aria-label={t`Edit this turn`}
                    className="nd-bare shrink-0 self-start opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-pill-hover)]"
                  >
                    <Pencil size={14} strokeWidth={1.5} />
                  </button>
                )}
                {!disabled && !isEditingGroup && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteGroup(g);
                    }}
                    title={g.indices.length === 1 ? t`Delete this line` : t`Delete this turn`}
                    aria-label={g.indices.length === 1 ? t`Delete this line` : t`Delete this turn`}
                    className="nd-bare shrink-0 self-start opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded text-[var(--color-text-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-pill-hover)]"
                  >
                    <X size={14} strokeWidth={1.5} />
                  </button>
                )}
              </>
            );
            return (
              <div
                key={vrow.key}
                data-index={gi}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vrow.start}px)`,
                }}
              >
              {sessions.length > 1 && g.firstInSession && (
                <SessionDivider
                  session={sessionById.get(g.sessionId)}
                  index={g.sessionIndex}
                />
              )}
              <div
                data-idx={gi}
                className={
                  "group px-2 py-1.5 rounded-[10px] transition-colors " +
                  (isActive
                    ? "bg-[var(--color-pill-hover)]"
                    : "hover:bg-[var(--color-pill-hover)]")
                }
              >
                {/* The turn's title: who spoke, and when in their take (#176).
                    The reader used to carry the name nowhere at all — only a
                    coloured dot, and `speakerColorMap` cycles four colours, so
                    the first and fifth speaker of a meeting wore the same blue
                    and the turn was unattributable. The NAME is the identity
                    now; the dot is the scanning aid, and still the control that
                    reassigns the turn.

                    The text below is NOT indented under the title: a turn runs
                    the full width of a panel that can be 320px, and an indent
                    would spend some of it re-stating an alignment the title
                    already gives. Chosen from five prototyped shapes — branch
                    `prototype/176-transcript-turns` holds the losing four.

                    The row's actions live up here rather than beside the text
                    for the same reason. An UNLABELLED turn therefore keeps the
                    old inline layout (below): with no title there is no line
                    for them to sit on, and a title bar holding nothing but two
                    hover-revealed buttons would cost every turn of a
                    never-diarized note a line of height to say nothing. */}
                {titled && (
                  <TurnTitle
                    name={g.label}
                    // Local to the turn's own take — timeline times are never
                    // rebased onto a note-wide clock.
                    meta={formatDuration(g.startMs)}
                    trailing={actions}
                    dot={
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void cycleGroupLabel(g);
                        }}
                        disabled={!cyclable || disabled}
                        title={cyclable ? t`${speaker} — click to reassign` : speaker}
                        className="nd-speaker-dot"
                        style={{
                          background: color,
                          left: 0,
                          top: "calc(0.5lh - 5px)",
                        }}
                        // Named for what the control DOES, not for who spoke:
                        // the name is visible beside it now, so repeating it
                        // here read the speaker out twice per turn.
                        aria-label={t`Reassign ${speaker}`}
                      />
                    }
                  />
                )}
                {/* A titled turn's text runs the full width under its
                    title; an unlabelled one keeps the old inline row, actions
                    and all. */}
                {titled ? (
                  body
                ) : (
                  <div className="flex items-start gap-1">
                    {body}
                    {actions}
                  </div>
                )}
              </div>
              </div>
            );
          });
          })()}
        </div>
      </div>
      )}
      {/* Hidden rather than unmounted in Clean, so it keeps its speed. */}
      <div className={cn("pt-3", fill && "shrink-0")} hidden={clean}>
        {audioAvailable ? (
          <PlayerBar
            audioRef={audioRef}
            src={activeUrl}
            sessions={sessions}
            activeSessionId={activePillId}
            onSelectSession={selectSession}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {sessions.length > 1 && (
              <RecordingSelect sessions={sessions} activeSessionId={activePillId} onSelect={selectSession} />
            )}
            <p className="text-xs text-[var(--color-text-muted)]">
              {keepAudio ? t`No audio saved for this recording.` : t`Audio not stored on this device.`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
});

// Session divider rendered in the styled reader at each take's first turn
// (#16). Manifest-derived and orientation-only — since it's anchored to the
// timeline (the same source the styled view renders from), it always sits at
// a real session boundary and never drifts, even when the user hand-edits the
// transcript textarea (that edits the DB text, not the timeline).
function SessionDivider({
  session,
  index,
}: {
  session: NoteSession | undefined;
  index: number;
}) {
  const caption = session ? formatSessionCaption(session) : "";
  const title = sessionTitle(index);
  return (
    <div data-find-skip className="flex items-center gap-2 px-2 pt-3 pb-1 select-none">
      <span className="nd-label shrink-0">{title}</span>
      {caption && caption !== title && (
        <span className="text-[10px] text-[color:var(--color-text-muted)] tracking-[0.02em]">
          {caption}
        </span>
      )}
      <span className="h-px flex-1 bg-[color:var(--color-line-visible)]" aria-hidden />
    </div>
  );
}

// "Diagnostics / Audio" links at the foot of the transcription settings. Each
// link is hidden until the corresponding files actually exist for this
// note, so we don't dangle dead links — diagnostics only after a
// diarize run has dumped its JSON, audio only when keep_audio was on
// at recording time. Clicks open the folder in Finder via Tauri's
// shell plugin (works on both files and directories on macOS).
//
// Re-polls on every recording-phase transition so the diarize step's
// diagnostic write becomes visible without a page refresh: depending
// only on `noteId` (which doesn't change) would leave the link hidden
// until the user navigated away and back.
function DiagnosticsLinks({ noteId }: { noteId: string }) {
  const { t } = useLingui();
  const [diagFiles, setDiagFiles] = useState<string[]>([]);
  const [audioFiles, setAudioFiles] = useState<string[]>([]);
  const phase = useRecordingStore((s) => s.status.phase);
  // A re-diarize writes a diagnostic dump too, and it no longer moves the
  // global phase (#187) — so re-poll on its own per-note flag as well.
  const rediarizing = useRecordingStore((s) => !!s.diarizing[noteId]);

  useEffect(() => {
    let cancelled = false;
    ipc.noteDiagnosticsFiles(noteId)
      .then((f) => {
        if (!cancelled) setDiagFiles(f);
      })
      .catch(() => {});
    ipc.noteAudioFiles(noteId)
      .then((f) => {
        if (!cancelled) setAudioFiles(f);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [noteId, phase, rediarizing]);

  const diagCount = diagFiles.length;
  const audioCount = audioFiles.length;
  const hasDiag = diagCount > 0;
  const hasAudio = audioCount > 0;
  if (!hasDiag && !hasAudio) return null;

  async function openDiag() {
    const dir = await ipc.noteDiagnosticsDir(noteId);
    await ipc.openInFinder(dir);
  }
  async function openAudio() {
    const dir = await ipc.noteAudioDir(noteId);
    await ipc.openInFinder(dir);
  }

  return (
    <div className="flex items-center gap-3 text-xs text-[var(--color-text-muted)] px-2.5 pt-2 pb-1 mt-1 border-t border-[var(--color-line)]">
      {hasDiag && (
        <button
          type="button"
          onClick={openDiag}
          className="underline hover:text-[var(--color-text)]"
          title={t`Open diagnostics folder in Finder`}
        >
          <Trans>Diagnostics ({diagCount})</Trans>
        </button>
      )}
      {hasAudio && (
        <button
          type="button"
          onClick={openAudio}
          className="underline hover:text-[var(--color-text)]"
          title={t`Open retained audio folder in Finder`}
        >
          <Trans>Audio ({audioCount})</Trans>
        </button>
      )}
    </div>
  );
}

type CleanTurn = Extract<CleanItem, { kind: "turn" }>;

/** The Clean view's paragraphs (#217), read as a document: a speaker's name
 *  heads each run of their paragraphs, and a click opens a paragraph in a card
 *  to edit its text or give it another speaker. Words no paragraph covers yet
 *  show as said, dimmed, or as a placeholder while a pass works on them. */
function CleanParagraphs({
  view,
  sessions,
  colors,
  speakers,
  pending,
  disabled,
  onEdit,
}: {
  view: CleanView;
  sessions: NoteSession[];
  colors: Map<string, string>;
  speakers: string[];
  pending: boolean;
  disabled: boolean;
  onEdit?: (sessionId: string, turnId: string, edit: CleanEdit) => Promise<void>;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<{ sessionId: string; item: CleanTurn } | null>(null);
  const [editText, setEditText] = useState("");
  const [editSpeaker, setEditSpeaker] = useState("");
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  // Focus leaves the card for the speaker menu, which must not count as leaving it.
  const speakerMenuOpen = useRef(false);
  const editingId = editing?.item.id ?? null;
  useEffect(() => {
    const ta = taRef.current;
    if (!editingId || !ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [editingId]);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [editingId, editText]);
  const sessionById = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const allSpeakers = useMemo(() => {
    const named = view.takes.flatMap((take) => take.items.map((i) => i.speaker));
    return Array.from(new Set([...speakers, ...named].filter(Boolean)));
  }, [speakers, view]);

  function save() {
    if (!editing) return;
    setEditing(null);
    const text = editText.trim().replace(/\s+/g, " ");
    const edit: CleanEdit = {};
    if (text && text !== editing.item.text) edit.text = text;
    if (editSpeaker && editSpeaker !== editing.item.speaker) edit.speaker = editSpeaker;
    if (!onEdit || (edit.text === undefined && edit.speaker === undefined)) return;
    void onEdit(editing.sessionId, editing.item.id, edit);
  }

  function open(sessionId: string, item: CleanTurn) {
    if (disabled || editingId === item.id) return;
    save();
    setEditText(item.text);
    setEditSpeaker(item.speaker);
    setEditing({ sessionId, item });
  }

  const dotFor = (speaker: string) => (
    <span
      className="nd-speaker-dot"
      style={{
        background: colors.get(speaker) ?? "var(--color-text-disabled)",
        left: 0,
        top: "calc(0.5lh - 5px)",
      }}
      aria-hidden
    />
  );

  return (
    <>
      {view.takes.map((take) => {
        const session = sessionById.get(take.sessionId);
        return (
          <div key={take.sessionId}>
            {view.takes.length > 1 && <SessionDivider session={session} index={session?.index ?? 0} />}
            {take.items.map((item, k) => {
              const run = startsRun(take.items, k) && !!item.speaker;
              const title = run && (
                <TurnTitle
                  dot={dotFor(item.speaker)}
                  name={item.speaker}
                  // The paragraph's own padding stands in for the title's
                  // margin, so name, text and runs sit where Verbatim's do.
                  className={cn("px-2 mb-0", k > 0 ? "pt-2.5" : "pt-1.5")}
                />
              );
              if (item.kind === "gap") {
                return (
                  <div key={`gap-${k}`}>
                    {title}
                    <div className="px-2 py-1">
                      {pending ? (
                        <PendingLines words={item.words} />
                      ) : (
                        <p className="text-[var(--color-text-muted)]" title={t`Not cleaned yet`}>
                          {item.text}
                        </p>
                      )}
                    </div>
                  </div>
                );
              }
              if (editingId === item.id && !disabled) {
                return (
                  <div key={item.id}>
                    {title}
                    <div
                      className="my-0.5 rounded-[10px] border border-[var(--color-accent-2)] bg-[var(--color-surface)] px-2 pt-1 pb-2 shadow-[0_0_0_3px_var(--color-accent-soft)]"
                      // Focus stays in the text while the card is used: a
                      // mousedown elsewhere in it would take focus to the
                      // page, and leaving the card saves it.
                      onMouseDown={(e) => {
                        if (e.target !== taRef.current && e.currentTarget.contains(e.target as Node)) e.preventDefault();
                      }}
                      onBlur={(e) => {
                        if (speakerMenuOpen.current) return;
                        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                        save();
                      }}
                    >
                      <textarea
                        ref={taRef}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditing(null);
                          } else if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            save();
                          }
                        }}
                        rows={1}
                        aria-label={t`Edit this paragraph`}
                        className="nd-bare block w-full text-[var(--color-text)]"
                      />
                      <div className="flex items-center gap-2 pt-2">
                        {allSpeakers.length >= 2 && (
                          <Menu onOpenChange={(next) => (speakerMenuOpen.current = next)}>
                            <MenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={t`Speaker: ${editSpeaker}`}
                                className="inline-flex items-center gap-1.5 h-7 min-w-0 pl-2.5 pr-2 rounded-full text-[13px] text-[var(--color-text)] bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-raised)] transition-colors"
                              >
                                <span
                                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                                  style={{ background: colors.get(editSpeaker) ?? "var(--color-text-disabled)" }}
                                  aria-hidden
                                />
                                <span className="truncate">{editSpeaker}</span>
                                <ChevronDown size={12} strokeWidth={2} className="shrink-0 text-[var(--color-text-muted)]" />
                              </button>
                            </MenuTrigger>
                            <MenuContent
                              aria-label={t`Speaker`}
                              onCloseAutoFocus={(e) => {
                                e.preventDefault();
                                taRef.current?.focus();
                              }}
                            >
                              {allSpeakers.map((name) => (
                                <MenuItem key={name} onSelect={() => setEditSpeaker(name)}>
                                  <span
                                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                                    style={{ background: colors.get(name) ?? "var(--color-text-disabled)" }}
                                    aria-hidden
                                  />
                                  <span className="flex-1 truncate">{name}</span>
                                  {name === editSpeaker && (
                                    <Check size={14} strokeWidth={2} className="shrink-0 text-[var(--color-accent-text)]" aria-hidden />
                                  )}
                                </MenuItem>
                              ))}
                            </MenuContent>
                          </Menu>
                        )}
                        <div className="flex-1" />
                        <button type="button" className="nd-btn" onClick={() => setEditing(null)}>
                          <Trans>Cancel</Trans>
                        </button>
                        <button type="button" className="nd-btn nd-btn-primary" onClick={save}>
                          <Trans>Save</Trans>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }
              return (
                <div key={item.id}>
                  {title}
                  <p
                    role={disabled ? undefined : "button"}
                    tabIndex={disabled ? undefined : 0}
                    // A click that ends a text selection leaves it for copying.
                    onClick={() => {
                      if (!window.getSelection()?.isCollapsed) return;
                      open(take.sessionId, item);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      open(take.sessionId, item);
                    }}
                    className={cn(
                      "px-2 py-0.5 rounded-[10px] transition-colors",
                      !disabled && "cursor-text hover:bg-[var(--color-pill-hover)]",
                    )}
                  >
                    {item.text}
                  </p>
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

/** A turn's placeholder while a clean pass works its way to it (#217): lines
 *  about the length of the text to come, so the page barely moves when it
 *  lands. */
function PendingLines({ words }: { words: number }) {
  return (
    <div aria-hidden>
      {pendingLineWidths(words).map((width, i) => (
        <div key={i} className="h-[1.65em] flex items-center">
          <span className="skeleton block h-[0.75em]" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Where Clean stands for this note (#217), when there is something to say,
 *  and the link that cleans what hasn't been. */
function CleanStatus({
  words,
  cleanedWords,
  stale,
  cleaning,
  error,
  onClean,
}: {
  /** Verbatim words, and of those the ones the clean paragraphs cover. */
  words: number;
  cleanedWords: number;
  /** The verbatim changed under paragraphs the user edited. */
  stale: boolean;
  cleaning: { done: number; total: number } | undefined;
  error: string | undefined;
  onClean?: (request: CleanRequest) => void;
}) {
  const { t } = useLingui();
  const percent = cleaning ? cleanPercent(cleaning) : null;
  let caption = "";
  if (cleaning) caption = percent === null ? t`Cleaning…` : t`Cleaning… ${percent}%`;
  else if (cleanedWords === 0) caption = error ? t`Not cleaned: ${error}` : t`Not cleaned yet.`;
  else if (stale) caption = t`The transcript changed after you edited this.`;
  else if (cleanedWords < words) caption = error ? t`Partly cleaned: ${error}` : t`Partly cleaned.`;
  if (!caption) return null;
  return (
    <div className="mb-2 text-xs text-[var(--color-text-muted)]" aria-live="polite">
      {caption}
      {onClean && !cleaning && !stale && cleanedWords < words && (
        <>
          {" "}
          <button
            type="button"
            onClick={() => onClean("missing")}
            className="nd-bare underline underline-offset-2 text-[var(--color-accent-text)] hover:text-[var(--color-text)]"
          >
            <Trans>Clean now</Trans>
          </button>
        </>
      )}
      {cleaning && (
        <ProgressTrack
          value={percent === null ? null : percent / 100}
          label={caption}
          className="mt-1.5"
        />
      )}
    </div>
  );
}

/** Speaker detection run again from the saved audio. On a note with more than
 *  one recording the backend unifies speakers across them instead. `enabled`
 *  is whether the action is offered at all; nothing is fetched otherwise. */
function useRediarize(noteId: string | null, multiSession: boolean, enabled: boolean) {
  const [hasAudio, setHasAudio] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phase = useRecordingStore((s) => s.status.phase);
  // A run still going when the user opens another note reports to nobody.
  const currentNote = useRef(noteId);
  currentNote.current = noteId;

  useEffect(() => {
    setBusy(false);
    setError(null);
  }, [noteId]);

  useEffect(() => {
    if (!noteId || !enabled) return;
    let cancelled = false;
    ipc.noteAudioFiles(noteId)
      .then((f) => {
        if (!cancelled) setHasAudio(f.length > 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [noteId, enabled, phase]);

  const run = useCallback(async () => {
    if (!noteId) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.rediarizeNote(noteId);
      // Re-diarize rewrote the session timelines — push them to the
      // workspace (#16); a no-op for Personal notes.
      void ipc.uploadNoteSessions(noteId);
    } catch (e) {
      if (currentNote.current === noteId) setError(String(e));
    } finally {
      if (currentNote.current === noteId) setBusy(false);
    }
  }, [noteId]);

  return { hasAudio, multiSession, busy, error, run };
}

/** The Transcript tab's language code and speaker count. It opens what the
 *  next transcription uses and everything that runs again over this
 *  transcript. */
function TranscriptSettings({
  summary,
  languageCode,
  speakerCount,
  language,
  speakers,
  rediarize,
  keepAudio,
  retranscribe,
  cleanAgain,
  diagnostics,
}: {
  /** The full "Norwegian · 3 speakers", for the tooltip and screen readers. */
  summary: string;
  languageCode: string;
  speakerCount: number;
  language: React.ReactNode;
  speakers: React.ReactNode;
  rediarize: { hasAudio: boolean; multiSession: boolean; busy: boolean; run: () => Promise<void> } | null;
  keepAudio: boolean;
  retranscribe: { run: () => void; disabled: boolean } | null;
  /** Clean again, with how many paragraphs the user edited, which it replaces. */
  cleanAgain: { edited: number; run: () => void } | null;
  diagnostics: React.ReactNode;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const row =
    "flex w-full items-center gap-2.5 px-2.5 py-1.5 rounded-md text-sm text-left text-[var(--color-text)] hover:bg-[var(--color-pill-hover)] transition-colors disabled:opacity-50 disabled:hover:bg-transparent";
  const icon = "shrink-0 text-[var(--color-text-muted)]";
  const actions = !!rediarize || !!retranscribe || !!cleanAgain;

  function act(run: () => void) {
    setOpen(false);
    run();
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setConfirming(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t`Transcription settings: ${summary}`}
          title={summary}
          className="inline-flex shrink-0 items-center gap-1 h-8 pl-2 pr-1.5 rounded-full text-[13px] whitespace-nowrap tabular-nums text-[var(--color-text-muted)] hover:bg-[var(--color-pill-hover)] hover:text-[var(--color-text)] data-[state=open]:bg-[var(--color-pill-hover)] data-[state=open]:text-[var(--color-text)] transition-colors"
        >
          <Languages size={14} strokeWidth={1.6} aria-hidden />
          <span>{languageCode}</span>
          {speakerCount > 0 && (
            <>
              <Users size={14} strokeWidth={1.6} aria-hidden className="ml-1" />
              <span>{speakerCount}</span>
            </>
          )}
          <ChevronDown size={12} strokeWidth={2} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" maxHeight={440} className="w-[280px]">
        {confirming && cleanAgain ? (
          <div className="flex flex-col gap-3 px-2.5 py-2">
            <p className="text-sm text-[var(--color-text)]">
              {plural(cleanAgain.edited, {
                one: "Clean again replaces the paragraph you edited.",
                other: "Clean again replaces the # paragraphs you edited.",
              })}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="nd-btn" onClick={() => setConfirming(false)}>
                <Trans>Cancel</Trans>
              </button>
              <button type="button" className="nd-btn nd-btn-primary" onClick={() => act(cleanAgain.run)}>
                <Trans>Clean again</Trans>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col">
            <div className="flex items-center gap-2 pl-2.5 pr-1 py-1">
              <span className="flex-1 text-sm text-[var(--color-text)]">
                <Trans>Language</Trans>
              </span>
              {language}
            </div>
            <div className="flex items-center gap-2 pl-2.5 pr-1 py-1">
              <span className="flex-1 text-sm text-[var(--color-text)]">
                <Trans>Speakers</Trans>
              </span>
              {speakers}
            </div>
            {actions && <div className="h-px bg-[var(--color-line)] my-1 mx-1" aria-hidden />}
            {rediarize && (
              <button
                type="button"
                className={row}
                disabled={!rediarize.hasAudio || rediarize.busy}
                onClick={() => act(() => void rediarize.run())}
                title={
                  !rediarize.hasAudio
                    ? keepAudio
                      ? t`Speaker re-detection needs the recording's audio, which isn't saved for this note.`
                      : t`Speaker re-detection needs stored audio — turn on Keep recorded audio in Settings → Recording.`
                    : rediarize.multiSession
                      ? t`Re-run speaker detection across all recordings on this note, so the same voice gets one label everywhere`
                      : t`Re-run speaker detection using the saved audio and the speaker count above`
                }
              >
                <Users size={15} strokeWidth={1.6} className={cn(icon, "self-start mt-0.5")} />
                <span className="flex-1 flex flex-col">
                  {rediarize.busy ? t`Detecting speakers…` : t`Detect speakers again`}
                  {!rediarize.hasAudio && (
                    <span className="text-xs text-[var(--color-text-muted)]">
                      <Trans>Needs stored audio</Trans>
                    </span>
                  )}
                </span>
              </button>
            )}
            {retranscribe && (
              <button
                type="button"
                className={row}
                disabled={retranscribe.disabled}
                onClick={() => act(retranscribe.run)}
                title={t`Re-transcribe from the saved audio, replacing this transcript. Uses the language and speaker count above.`}
              >
                <FileText size={15} strokeWidth={1.6} className={icon} />
                <Trans>Transcribe again</Trans>
              </button>
            )}
            {cleanAgain && (
              <button
                type="button"
                className={row}
                onClick={() => (cleanAgain.edited > 0 ? setConfirming(true) : act(cleanAgain.run))}
                title={t`The model checks where speakers change and rewrites every paragraph anew.`}
              >
                <Sparkles size={15} strokeWidth={1.6} className={icon} />
                <Trans>Clean again</Trans>
              </button>
            )}
            {diagnostics}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
