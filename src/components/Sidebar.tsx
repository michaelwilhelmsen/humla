import { Link, useNavigate, useLocation } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  FileAudio,
  Files,
  Folder as FolderIcon,
  FolderPlus,
  Home as HomeIcon,
  MessageCircle,
  Plus,
  Search,
  Settings as SettingsIcon,
  Trash2,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNotesStore } from "../lib/store";
import { ipc, type Folder } from "../lib/ipc";
import { cn } from "../lib/cn";
import { ContextMenu, ContextMenuItem } from "./ContextMenu";
import { Modal } from "../pages/settings/components/Modal";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { SetupNag } from "./SetupNag";
import { ImportDialog } from "./ImportDialog";
import { ChatConversations } from "./ChatConversations";
import { useCloudStore } from "../lib/cloud";
import { trafficLightSpacerCssPx, useZoomStore } from "../lib/zoom";
import { isListPath, parseListParams, searchTarget } from "../lib/noteListParams";
import { takeFocusOnMount } from "../lib/searchFocus";

// Humla mark sourced from humla-small.svg — single-path silhouette of
// the bee's head + antennae arc. Uses currentColor so it inherits text
// color from its parent (set on the brand row).
function HumlaMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={(size * 92) / 120}
      viewBox="0 0 120 92"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M20.3123 1.16238C14.6123 4.36238 15.5123 7.96238 23.7123 15.6624C30.1123 21.5624 38.7123 32.4624 37.7123 33.3624C37.5123 33.4624 34.4123 35.1624 30.8123 37.0624C17.0123 44.3624 4.21234 61.7624 0.912338 77.7624C-0.787662 85.8624 -1.08766 85.4624 8.91234 87.3624C40.2123 93.3624 76.5123 93.5624 108.112 87.8624C121.712 85.3624 121.512 85.6624 117.712 73.3624C112.812 57.3624 104.212 46.1624 90.2123 37.6624C86.8123 35.6624 83.5123 33.9624 82.9123 33.9624C82.3123 33.9624 81.8123 33.5624 81.8123 33.0624C81.8123 31.0624 90.9123 19.9624 96.7123 14.9624C103.412 9.06238 104.512 5.66238 100.812 1.96238C97.6123 -1.23762 94.0123 -0.537622 89.5123 4.16238C85.3123 8.56238 74.4123 24.6624 73.3123 27.8624C72.8123 29.4624 71.5123 29.6624 60.2123 29.6624H47.7123L44.2123 23.5624C39.4123 15.4624 31.2123 4.46238 28.1123 1.96238C25.2123 -0.337619 23.2123 -0.537622 20.3123 1.16238Z"
        fill="currentColor"
      />
    </svg>
  );
}

// The search field and a note list's `?q=`. Typing sends the field's text to
// the URL of the list in view (or the one the open note came from, else All
// notes); the field takes the URL's text only when it changed elsewhere (Back,
// the page's clear button, leaving the list). Router updates land in a
// transition, so a field bound to the URL would fall behind the keyboard:
// `sent` holds what was typed and not yet seen come back.
function useSearchField(): [string, (next: string) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const onResults = isListPath(location.pathname);
  const urlQuery = onResults ? parseListParams(location.search).q : "";
  const [query, setQuery] = useState(urlQuery);
  const sent = useRef<string[]>([]);

  useEffect(() => {
    const echoed = sent.current.lastIndexOf(urlQuery);
    if (echoed !== -1) {
      sent.current.splice(0, echoed + 1);
      return;
    }
    sent.current = [];
    setQuery(urlQuery);
  }, [urlQuery]);

  function change(next: string) {
    setQuery(next);
    const q = next.trim();
    const pending = sent.current;
    const current = pending.length > 0 ? pending[pending.length - 1] : urlQuery.trim();
    const showingResults = pending.length > 0 || onResults;
    if (q === current || (!q && !showingResults)) return;
    pending.push(q);
    // One history entry per search: the first keystroke pushes, the rest
    // refine it in place.
    navigate(searchTarget(location, q), { replace: showingResults && current !== "" });
  }

  return [query, change];
}

export function Sidebar({ onCollapse }: { onCollapse: () => void }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const location = useLocation();
  const notes = useNotesStore((s) => s.notes);
  const folders = useNotesStore((s) => s.folders);
  const upsertLocal = useNotesStore((s) => s.upsertLocal);
  const upsertFolder = useNotesStore((s) => s.upsertFolder);
  const [q, setQ] = useSearchField();
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (takeFocusOnMount()) searchRef.current?.focus();
  }, []);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  // Path of the file awaiting an import-config dialog. Non-null while the
  // dialog is open, between picking the file and confirming language/speakers.
  const [importPath, setImportPath] = useState<string | null>(null);

  // Import an existing audio file. Step 1: pick the file. We then open a config
  // dialog (language + speakers) rather than importing immediately — the
  // transcription runs once and can't be re-run per language, so the language
  // must be chosen before it starts, not corrected on the note afterward.
  async function importAudio() {
    let selected: string | string[] | null;
    try {
      selected = await open({
        multiple: false,
        filters: [
          {
            name: t({ message: "Audio", comment: "File type filter in the import dialog" }),
            // Whatever AVFoundation decodes — the sidecar handles the rest.
            extensions: ["m4a", "mp3", "wav", "aac", "caf", "aiff", "aif", "m4b", "mp4"],
          },
        ],
      });
    } catch {
      return; // dialog unavailable / cancelled
    }
    if (typeof selected !== "string") return; // cancelled or multi (shouldn't happen)
    setImportPath(selected);
  }

  // Step 2: config confirmed. Create the note with the chosen language +
  // speaker hint and kick off the pipeline; navigate so the transcript fills
  // in live. Throws propagate to the dialog, which surfaces the error inline.
  async function confirmImport(language: string, expectedSpeakers: number | null) {
    const path = importPath;
    if (!path) return;
    const note = await ipc.importAudio(path, language, expectedSpeakers);
    upsertLocal(note);
    setImportPath(null);
    navigate(`/note/${note.id}`);
  }

  async function commitNewFolder() {
    const name = newFolderName.trim();
    if (!name) {
      setCreatingFolder(false);
      setNewFolderName("");
      return;
    }
    try {
      const folder = await ipc.createFolder(name);
      upsertFolder(folder);
    } finally {
      setCreatingFolder(false);
      setNewFolderName("");
    }
  }

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of notes) {
      if (n.folder_id) map.set(n.folder_id, (map.get(n.folder_id) ?? 0) + 1);
    }
    return map;
  }, [notes]);

  const empty = folders.length === 0 && notes.length === 0;
  // A folder chat swaps the section for the same reason `/chat` does (#110) — the
  // list on screen is that surface's conversations, and showing the folder tree
  // beneath a folder's own chat would offer navigation the page already is.
  const onChat = location.pathname === "/chat" || /^\/folder\/[^/]+\/chat$/.test(location.pathname);
  // Webview zoom scales the DOM but not the native traffic lights, so the
  // clearance strip grows as 1/zoom to keep ~34 device px under the lights.
  const zoom = useZoomStore((s) => s.zoom);

  return (
    <div className="h-full flex flex-col px-2.5 pb-2.5">
      {/* Traffic-light clearance + window drag handle — the macOS lights
          sit over this strip in the nav card's top-left. */}
      <div
        data-tauri-drag-region
        className="w-full shrink-0"
        style={{ height: `${trafficLightSpacerCssPx(zoom)}px` }}
      />

      {/* Brand */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between pl-2 pr-0 pb-3"
      >
        <div className="no-drag flex items-center gap-2 select-none text-[var(--color-text)]">
          <HumlaMark size={18} />
          <span className="text-[15px] font-semibold tracking-[-0.01em]">Humla</span>
        </div>
        <button
          onClick={onCollapse}
          data-tauri-drag-region="false"
          className="no-drag p-1.5 rounded-[var(--radius)] hover:bg-[var(--color-pill-hover)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
          aria-label={t`Collapse sidebar`}
          title={t`Collapse sidebar`}
        >
          <ChevronLeft size={16} strokeWidth={1.5} />
        </button>
      </div>

      <WorkspaceSwitcher />

      {/* .nd-bar owns height, side padding and radius — graphite's recipe names
          all three for a bar, and they differ from its nav rows. */}
      <div className="no-drag nd-bar mt-2.5">
        <Search size={14} strokeWidth={1.5} className="text-[var(--color-icon)] shrink-0" />
        <input
          ref={searchRef}
          data-search-input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (!q) return e.currentTarget.blur();
              // Ahead of the page's own Esc, which clears a selection.
              e.stopPropagation();
              setQ("");
            } else if (e.key === "ArrowDown") {
              const first = document.querySelector<HTMLElement>("[data-search-results] a");
              if (first) {
                e.preventDefault();
                first.focus();
              }
            }
          }}
          placeholder={t`Search notes`}
          className="flex-1 text-sm min-w-0 bg-transparent"
        />
        {q ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ("");
              searchRef.current?.focus();
            }}
            title={t`Clear search (Esc)`}
            aria-label={t`Clear search`}
            className="nd-btn-icon nd-btn-icon-sm -mr-1.5"
          >
            <X size={14} strokeWidth={1.7} />
          </button>
        ) : (
          <kbd className="shrink-0 px-1.5 py-0.5 text-[10px] text-[var(--color-text-disabled)] border border-[var(--color-line-visible)] rounded tabular-nums">
            ⌘K
          </kbd>
        )}
      </div>

      {/* Scrollable nav body: primary links, then the Folders section. */}
      <div className="flex-1 overflow-y-auto -mx-1 px-1 mt-3.5">
        <div className="flex flex-col gap-1">
          <NavItem to="/" icon={HomeIcon} label={t`Home`} active={location.pathname === "/"} />
          <NavItem
            to="/all-notes"
            icon={Files}
            label={t`All notes`}
            active={location.pathname === "/all-notes"}
            count={notes.length}
          />
          {/* Chat sits directly under "All notes" — both are library-level
              destinations, so they belong on the same tier (#95). */}
          <NavItem
            to="/chat"
            icon={MessageCircle}
            label={t({ message: "Chat", comment: "Navigation: chat with your notes" })}
            active={location.pathname === "/chat"}
          />
          <button
            type="button"
            onClick={importAudio}
            title={t`Import an existing audio file as a new note`}
            className="no-drag nd-navrow w-full"
          >
            <FileAudio size={16} strokeWidth={1.6} className="shrink-0 opacity-85" />
            <span className="flex-1 truncate text-left">
              <Trans>Import audio</Trans>
            </span>
          </button>
        </div>

        {onChat ? (
          // Route-dependent section (#95): on `/chat` the body below the nav items
          // lists conversations instead of folders. Folders are inert there, and a
          // conversation list is navigation, so this is where it belongs. Only the
          // section swaps — nav, search and the footer stay put, so nothing the
          // user needs to leave with disappears.
          // No divider above it: the section label already separates it, and a
          // hairline plus a label is two devices doing one job.
          <div className="mt-4">
            <ChatConversations />
          </div>
        ) : (
          <>
            <Divider />
            <div className="nd-label flex items-center justify-between px-2 pb-1.5">
              <span>
                <Trans>Folders</Trans>
              </span>
              <button
                onClick={() => setCreatingFolder(true)}
                aria-label={t`New folder`}
                title={t`New folder`}
                className="grid place-items-center w-5 h-5 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-pill-hover)] transition-colors"
              >
                <Plus size={14} strokeWidth={2} />
              </button>
            </div>

            {creatingFolder && (
              <div className="flex items-center gap-2 px-2 py-2 mb-0.5 rounded-[var(--radius)] border border-[var(--color-text-muted)] bg-[var(--color-surface)]">
                <FolderPlus size={15} strokeWidth={1.5} className="shrink-0 text-[var(--color-text-muted)]" />
                <input
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitNewFolder();
                    else if (e.key === "Escape") {
                      setCreatingFolder(false);
                      setNewFolderName("");
                    }
                  }}
                  onBlur={commitNewFolder}
                  placeholder={t`Folder name`}
                  className="flex-1 text-sm min-w-0 bg-transparent"
                />
              </div>
            )}

            {empty && !creatingFolder ? (
              <div className="px-2 py-4 text-sm text-[var(--color-text-muted)]">
                <Trans>No notes yet</Trans>
              </div>
            ) : folders.length === 0 && !creatingFolder ? (
              <div className="px-2 py-3 text-xs text-[var(--color-text-muted)]">
                <Trans>No folders yet</Trans>
              </div>
            ) : (
              folders.map((f) => (
                <FolderRow
                  key={f.id}
                  folder={f}
                  count={folderCounts.get(f.id) ?? 0}
                  active={location.pathname === `/folder/${f.id}`}
                />
              ))
            )}
          </>
        )}
      </div>

      {/* Pinned footer */}
      <Divider />
      <NavItem to="/trash" icon={Trash2} label={t`Trash`} active={location.pathname === "/trash"} />
      {/* Setup nag — renders only while the recording pipeline isn't functional
          (shared predicate). Sits above Settings; self-hides when all set. */}
      <SetupNag />
      <NavItem
        to="/settings"
        icon={SettingsIcon}
        label={t`Settings`}
        active={location.pathname.startsWith("/settings")}
        title="⌘,"
      />
      <AccountRow />

      {importPath && (
        <ImportDialog
          path={importPath}
          onCancel={() => setImportPath(null)}
          onConfirm={confirmImport}
        />
      )}
    </div>
  );
}

// Hairline divider between nav groups. 0.5px reads as a crisp warm line on
// the card surface in both themes.
function Divider() {
  return <div className="h-px bg-[var(--color-line)] mx-1.5 my-3" />;
}

// A primary / footer nav row: leading icon, label, optional trailing count.
// Active = surface lift (sits above the card); hover = a faint tint.
function NavItem({
  to,
  icon: Icon,
  label,
  active,
  count,
  title,
}: {
  to: string;
  icon: typeof HomeIcon;
  label: string;
  active: boolean;
  count?: number;
  title?: string;
}) {
  return (
    <Link
      to={to}
      title={title}
      className={cn(
        // .nd-navrow owns the height, radius, label size and icon gap so a
        // theme can restate the navigation (graphite: 28px rows, 13px labels,
        // 9px radius) without touching this file.
        "no-drag nd-navrow",
        active &&
          "is-active font-medium shadow-[0_1px_2px_rgba(0,0,0,0.05)]",
      )}
    >
      {/* `size` stays as the fallback for any context the .nd-navrow > svg rule
          doesn't reach; the theme's --icon-size overrides it where it does. */}
      <Icon size={16} strokeWidth={1.6} className="shrink-0 opacity-85" />
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="text-[11px] text-[var(--color-text-disabled)] tabular-nums">{count}</span>
      )}
    </Link>
  );
}

function FolderRow({
  folder,
  count,
  active,
}: {
  folder: Folder;
  count: number;
  active: boolean;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const location = useLocation();
  const upsertFolder = useNotesStore((s) => s.upsertFolder);
  const removeFolder = useNotesStore((s) => s.removeFolder);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(folder.name);
  // `undefined` = closed. Otherwise the conversations about to be destroyed —
  // `null` when the listing FAILED, which still confirms but can't name a number.
  const [confirmDelete, setConfirmDelete] = useState<{ id: string }[] | null | undefined>(
    undefined,
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function openMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setMenuPos({ x: e.clientX, y: e.clientY });
  }

  function startRename() {
    setMenuPos(null);
    setDraftName(folder.name);
    setEditing(true);
  }

  async function commitRename() {
    const name = draftName.trim();
    if (!name || name === folder.name) {
      setEditing(false);
      return;
    }
    try {
      await ipc.renameFolder(folder.id, name);
      upsertFolder({ ...folder, name, updated_at: Date.now() });
    } finally {
      setEditing(false);
    }
  }

  async function deleteHere() {
    setMenuPos(null);
    // Notes fall back to root rather than being deleted, so THAT part is
    // recoverable. The folder's chat conversations are not (#110): they go with
    // it, because a folder thread's whole reach was that folder. So this confirms
    // only when there is something unrecoverable to lose — a folder with no
    // conversations deletes as immediately as it always did — and the prompt, when
    // it appears, names the actual cost rather than asking "are you sure?" about
    // something that isn't at risk.
    //
    // A FAILED listing confirms rather than proceeding. Treating "couldn't ask" as
    // "nothing there" is the one wrong way to be wrong here: it turns an unknown
    // number of unrecoverable threads into a silent hard delete. `null` says so.
    let threads: { id: string }[] | null = null;
    try {
      threads = await ipc.chatListConversations({ kind: "folder", folderId: folder.id });
    } catch {
      threads = null;
    }
    if (threads !== null && threads.length === 0) {
      await commitDelete([]);
      return;
    }
    setConfirmDelete(threads);
  }

  async function commitDelete(threads: { id: string }[] | null) {
    // Delete the conversations FIRST, and through the normal per-conversation
    // command rather than by dropping local rows (#110).
    //
    // In a workspace a folder thread is server-authoritative — the local row is
    // only a handle — so `db::delete_folder`'s local cascade would leave the real
    // thread alive on the server, pointing at a folder that no longer exists:
    // unreachable, still listed for teammates, and clamping to nothing. That
    // command is also where the server's own rule lives (only the thread's
    // creator, or a workspace owner/admin, may delete one).
    //
    // So a refusal ABORTS the folder delete rather than being swallowed. A folder
    // that half-deleted — gone locally, its threads still on the server — is worse
    // than one that didn't delete, because nothing would ever offer to finish it.
    setDeleteError(null);
    try {
      // A listing that failed at menu time is retried here rather than treated as
      // an empty one. Without it, "delete anyway" would delete the folder while
      // every server-side thread survived pointing at it — precisely the orphan
      // this whole function exists to prevent.
      const doomed =
        threads ??
        (await ipc.chatListConversations({ kind: "folder", folderId: folder.id }));
      for (const c of doomed) {
        await ipc.chatDeleteConversation({ kind: "folder", folderId: folder.id }, c.id);
      }
    } catch (e) {
      setDeleteError(String(e));
      return;
    }
    await ipc.deleteFolder(folder.id);
    removeFolder(folder.id);
    setConfirmDelete(undefined);
    // If we're sitting on this folder's page — or its chat — navigate home so we
    // don't end up on a dead route.
    if (location.pathname.startsWith(`/folder/${folder.id}`)) navigate("/all-notes");
  }

  if (editing) {
    return (
      <div className="no-drag flex items-center gap-2 px-2.5 py-2 mb-0.5 rounded-[var(--radius)] border border-[var(--color-text-muted)] bg-[var(--color-surface)]">
        <FolderIcon size={15} strokeWidth={1.5} className="shrink-0 text-[var(--color-text-muted)]" />
        <input
          autoFocus
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            else if (e.key === "Escape") setEditing(false);
          }}
          onBlur={commitRename}
          className="flex-1 text-sm min-w-0 bg-transparent"
        />
      </div>
    );
  }

  return (
    <>
      <Link
        to={`/folder/${folder.id}`}
        onContextMenu={openMenu}
        className={cn(
          "no-drag group nd-navrow mb-0.5",
          active && "is-active font-medium shadow-[0_1px_2px_rgba(0,0,0,0.05)]",
        )}
      >
        <FolderIcon size={16} strokeWidth={1.6} className="shrink-0 opacity-85" />
        <span className="flex-1 truncate">{folder.name}</span>
        {count > 0 && (
          <span className="text-[11px] text-[var(--color-text-disabled)] tabular-nums">
            {count}
          </span>
        )}
      </Link>
      {menuPos && (
        <ContextMenu x={menuPos.x} y={menuPos.y} onClose={() => setMenuPos(null)}>
          <ContextMenuItem
            onClick={() => {
              setMenuPos(null);
              navigate(`/folder/${folder.id}/chat`);
            }}
          >
            <Trans>Chat about this folder</Trans>
          </ContextMenuItem>
          <ContextMenuItem onClick={startRename}>
            <Trans>Rename</Trans>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void deleteHere()} danger>
            <Trans>Delete</Trans>
          </ContextMenuItem>
        </ContextMenu>
      )}
      <Modal
        open={confirmDelete !== undefined}
        onClose={() => {
          setConfirmDelete(undefined);
          setDeleteError(null);
        }}
        title={t`Delete folder`}
      >
        <p className="text-[14px] text-[var(--color-text)]">
          {confirmDelete === null
            ? t`Delete “${folder.name}”? Its notes move out of the folder, but any chat conversations about it are deleted for good.`
            : t`${plural(confirmDelete?.length ?? 0, {
                one: `Delete “${folder.name}”? Its notes move out of the folder, but its chat conversation is deleted for good.`,
                other: `Delete “${folder.name}”? Its notes move out of the folder, but its # chat conversations are deleted for good.`,
              })}`}
        </p>
        {deleteError && (
          <p className="mt-3 text-[13px]" style={{ color: "var(--color-danger)" }}>
            {t`${deleteError} — the folder was left alone.`}
          </p>
        )}
        <div className="flex justify-end gap-2 mt-5">
          <button
            className="nd-btn"
            onClick={() => {
              setConfirmDelete(undefined);
              setDeleteError(null);
            }}
          >
            <Trans>Cancel</Trans>
          </button>
          <button
            className="nd-btn"
            style={{ color: "var(--color-danger)" }}
            onClick={() => void commitDelete(confirmDelete ?? null)}
          >
            <Trans>Delete</Trans>
          </button>
        </div>
      </Modal>
    </>
  );
}

// Signed-in profile presence pinned at the bottom of the nav. Hidden when
// signed out (the workspace switcher already offers a sign-in affordance).
function AccountRow() {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  if (!status.logged_in || !status.user) return null;
  const u = status.user;
  return (
    <Link
      to="/settings?tab=account"
      className="no-drag flex items-center gap-2.5 mt-1 px-2 py-2 rounded-[var(--radius)] hover:bg-[var(--color-pill-hover)] transition-colors"
      title={t`Account`}
    >
      <span className="shrink-0 grid place-items-center w-6 h-6 rounded-full bg-[var(--color-surface-raised)] text-[11px] font-semibold text-[var(--color-text)]">
        {(u.name || u.email).slice(0, 1).toUpperCase()}
      </span>
      <span className="flex-1 min-w-0 flex flex-col leading-tight">
        <span className="truncate text-[13px] text-[var(--color-text)]">{u.name || u.email}</span>
        {u.name && (
          <span className="truncate text-[11px] text-[var(--color-text-disabled)]">{u.email}</span>
        )}
      </span>
    </Link>
  );
}
