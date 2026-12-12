import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { createNoteForRoute } from "./createNote";
import { ipc, onMeetingTakeNotes, onToggleRecord } from "./ipc";
import { resolveHotkeyAction } from "./hotkey";
import { useNotesStore, useRecordingStore } from "./store";
import { failure } from "./commandError";
import { useCloudStore } from "./cloud";
import { useZoomStore } from "./zoom";
import { focusSearch } from "./searchFocus";
import { requestFind } from "./findInNote";

// Is the note on this route one this user may record into? The Record button is
// hidden for viewers on a shared note, so every keyboard path has to be gated
// the same way.
function routeNoteIsReadOnly(noteId: string): boolean {
  const note = useNotesStore.getState().notes.find((n) => n.id === noteId);
  if (!note?.workspace_id) return false;
  const role = useCloudStore
    .getState()
    .status.workspaces.find((w) => w.id === note.workspace_id)?.role;
  return role === "viewer";
}

function routeNoteId(pathname: string): string | null {
  return pathname.match(/^\/note\/([^/]+)$/)?.[1] ?? null;
}

function recordableRouteNote(pathname: string): string | null {
  const id = routeNoteId(pathname);
  return id && !routeNoteIsReadOnly(id) ? id : null;
}

export function useGlobalShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    async function onKey(e: KeyboardEvent) {
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      if ((e.key === "f" || e.key === "k") && document.querySelector("[aria-modal=true]")) {
        e.preventDefault();
        return;
      }

      if (e.key === "n" && !e.shiftKey) {
        e.preventDefault();
        const note = await createNoteForRoute(location.pathname);
        navigate(`/note/${note.id}`);
      } else if (e.key === ",") {
        e.preventDefault();
        // No-op while the settings dialog is already open — a second push
        // would stack /settings history entries and break "Esc closes".
        if (!location.pathname.startsWith("/settings")) navigate("/settings");
      } else if (e.key === "r") {
        e.preventDefault();
        const { status } = useRecordingStore.getState();
        if (status.phase === "recording") {
          await ipc.recordingPause();
        } else if (status.phase === "paused") {
          await ipc.recordingResume();
        } else if (status.phase === "idle" && status.noteId === null) {
          const id = recordableRouteNote(window.location.pathname);
          if (id) await ipc.recordingStart(id);
        }
      } else if (e.key === "k") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "f" && !e.shiftKey) {
        // On a note, find in it; on a list, the search field filters the list.
        e.preventDefault();
        if (routeNoteId(location.pathname)) requestFind();
        else focusSearch();
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        await useZoomStore.getState().zoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        await useZoomStore.getState().zoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        await useZoomStore.getState().zoomReset();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, location.pathname]);

  // The global record hotkey (#21), when it fires with the window on screen.
  // The backend hands it over rather than deciding, because what it should do
  // depends on the route — see `resolveHotkeyAction`.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onToggleRecord(async () => {
      const { status } = useRecordingStore.getState();
      const routeId = routeNoteId(window.location.pathname);
      const action = resolveHotkeyAction({
        phase: status.phase,
        activeNoteId: status.noteId,
        routeNoteId: routeId,
        routeReadOnly: routeId ? routeNoteIsReadOnly(routeId) : false,
      });
      try {
        if (action.kind === "stop") {
          await ipc.recordingStop();
        } else if (action.kind === "start") {
          await ipc.recordingStart(action.noteId);
        } else if (action.kind === "startNew") {
          // Unfiled, like the same hotkey with the window hidden: which folder
          // the window happens to show says nothing about this meeting.
          const note = await ipc.createNote();
          useNotesStore.getState().upsertLocal(note);
          navigate(`/note/${note.id}`);
          await ipc.recordingStart(note.id);
        }
      } catch (e) {
        useRecordingStore.getState().pushError({ noteId: null, ...failure(e) });
      }
    }).then((u) => {
      // Tauri's listen() is async and can resolve after a StrictMode remount
      // has torn this effect down (see feedback_tauri_listen_strictmode).
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [navigate]);

  // "Take notes" on a detected meeting's prompt (#86), with the window on screen.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onMeetingTakeNotes(async () => {
      const open = recordableRouteNote(window.location.pathname);
      try {
        const note = await ipc.meetingRecord(open);
        if (note.id !== open) {
          useNotesStore.getState().upsertLocal(note);
          navigate(`/note/${note.id}`);
        }
      } catch (e) {
        useRecordingStore.getState().pushError({ noteId: null, ...failure(e) });
      }
    }).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [navigate]);
}
