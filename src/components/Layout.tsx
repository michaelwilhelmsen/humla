import { useLingui } from "@lingui/react/macro";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { PanelLeft } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { Toaster } from "./Toaster";
import { Updater } from "./Updater";
import { OrgAudioNotice } from "./OrgAudioNotice";
import { CaptureIndicator, indicatorState } from "./RecordingBar";
import { useCaptureElapsed } from "../lib/captureClock";
import { ErrorBoundary } from "./ErrorBoundary";
import { bindBackendListeners, useRecordingStore } from "../lib/store";
import { readPanelOpen } from "../lib/notePanel";
import { onOpenSearch } from "../lib/searchFocus";

export type LayoutOutletContext = {
  sidebarCollapsed: boolean;
  setNotePanelOpen: (open: boolean) => void;
};

export function Layout() {
  const { t } = useLingui();
  const location = useLocation();
  const navigate = useNavigate();
  const [notePanelOpen, setNotePanelOpen] = useState(readPanelOpen);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const [manualCollapsed, setManualCollapsed] = useState<boolean | null>(null);
  const [viewportWidth, setViewportWidth] = useState(
    typeof window !== "undefined" ? window.innerWidth : 1200,
  );

  useEffect(() => {
    bindBackendListeners();
  }, []);

  useEffect(() => onOpenSearch(() => setManualCollapsed(false)), []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const splitNote = location.pathname.startsWith("/note/") && notePanelOpen;
  const narrow = viewportWidth < (splitNote ? 1050 : 900);
  const collapsed = manualCollapsed ?? narrow;
  const overlay = narrow && !collapsed;

  useEffect(() => {
    if (!document.activeElement?.matches("[data-search-input]")) setManualCollapsed(null);
  }, [narrow]);

  useEffect(() => {
    if (!overlay) return;
    const nav = sidebar.current;
    if (!nav?.contains(document.activeElement)) nav?.querySelector("button")?.focus();
    const dismiss = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !nav?.contains(event.target as Node)) return;
      if (event.key === "Escape") closeOverlay();
      if (event.key === "ArrowDown" && (event.target as HTMLElement).matches("[data-search-input]")) {
        if (!document.querySelector("[data-search-results] a")) return;
        setManualCollapsed(true);
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-search-results] a")?.focus());
      }
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [overlay]);

  function closeOverlay() {
    setManualCollapsed(true);
    requestAnimationFrame(() => sidebarButton.current?.focus());
  }

  const recStatus = useRecordingStore((s) => s.status);
  const transcribing = useRecordingStore((s) => s.transcribing);
  const elapsed = useCaptureElapsed();
  const subjectNoteId = indicatorState(recStatus, transcribing)?.noteId ?? null;
  const onCaptureNote =
    subjectNoteId !== null && location.pathname === `/note/${subjectNoteId}`;

  return (
    <div className="flex h-full p-1.5 gap-1.5 bg-[var(--color-canvas)]">
      {overlay && (
        <div className="fixed inset-0 z-40 bg-black/20" aria-hidden onClick={closeOverlay} />
      )}
      {!collapsed && (
        <aside
          ref={sidebar}
          onClick={(event) => {
            if (overlay && (event.target as Element).closest("a[href]")) setManualCollapsed(true);
          }}
          className={`shrink-0 w-[228px] overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-sidebar-bg)] shadow-[var(--shadow-card)] ${overlay ? "fixed inset-y-1.5 left-1.5 z-50" : ""}`}
        >
          <Sidebar onCollapse={closeOverlay} />
        </aside>
      )}
      <main inert={overlay} className="flex-1 min-w-0 relative">
        {/* Drag strip on the main column too, so users can grab the
            window from anywhere along the title-bar zone, not just the
            sidebar. */}
        <div
          data-tauri-drag-region
          className="absolute top-0 left-0 right-0 h-9 z-20"
        />
        {/* Collapsed → expand toggle in the title-bar zone, just right of
            the traffic lights (Claude-desktop style). */}
        {collapsed && (
          <button
            type="button"
            ref={sidebarButton}
            onClick={() => setManualCollapsed(false)}
            data-tauri-drag-region="false"
            aria-label={t`Open sidebar`}
            title={t`Open sidebar`}
            className="no-drag absolute top-1.5 left-[72px] z-40 grid place-items-center w-9 h-9 rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-pill-hover)] hover:text-[var(--color-text)] transition-colors"
          >
            <PanelLeft size={17} strokeWidth={1.7} />
          </button>
        )}
        <TopBar />
        <ErrorBoundary key={location.pathname}>
          <Outlet context={{ sidebarCollapsed: collapsed || overlay, setNotePanelOpen }} />
        </ErrorBoundary>
      </main>
      <Toaster />
      <Updater />
      <OrgAudioNotice />
      {!onCaptureNote && (
        <CaptureIndicator
          variant="compact"
          elapsed={elapsed}
          onOpen={() => subjectNoteId && navigate(`/note/${subjectNoteId}`)}
        />
      )}
    </div>
  );
}
