import { useCallback, useState, type ReactNode } from "react";
import { ArrowDownUp, ArrowUpRight, Calendar, Check, ChevronDown, CircleCheck, CircleDot, Building2, FileAudio, FileText, Folder, Languages, Lock, MoreHorizontal, Pause, Search, ShieldCheck, Table2, Tag, Users, Video, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { Trans, useLingui } from "@lingui/react/macro";
import { latestReleases, type Release } from "../content/releases";
import { intlLocale } from "../lib/locale";
import { speakerCountLabel } from "../lib/speakerCount";
import { speakerColorMap } from "./SpeakerLabels";
import { rowClass } from "./ui/surface";
import { Modal } from "../pages/settings/components/Modal";
import "../styles/releases.css";

// English keeps the day-first date the release notes were written with.
function releaseDate(date: string) {
  const locale = intlLocale() === "en" ? "en-GB" : intlLocale();
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, {
    day: "numeric", month: "short", year: "numeric",
  });
}

function PreviewNote({ recording = false, body }: { recording?: boolean; body?: ReactNode }) {
  return (
    <div className="nd-notecard release-preview-note">
      <div className="release-preview-date">15 Sept · 09:30</div>
      <h4>Product catch-up</h4>
      <p>{body ?? "Review the latest designs and agree on what we want to focus on next."}</p>
      <div className="release-preview-note-meta">
        <span className={recording ? "release-preview-recording" : "release-preview-summarized"}>
          <i />{recording ? "Recording" : "Summarized"}{recording && <span>04:32</span>}
        </span>
        <span><Folder size={12} strokeWidth={1.7} />Product</span>
      </div>
    </div>
  );
}

const PREVIEW_TURNS = [
  { speaker: "Speaker 1", at: "0:04", text: "Let’s start with the new designs." },
  { speaker: "Speaker 2", at: "0:09", text: "The home screen feels much calmer now." },
  { speaker: "Speaker 3", at: "0:15", text: "I’d like one more pass on Settings." },
  { speaker: "Speaker 4", at: "0:21", text: "Then that’s our focus for next week." },
];
const PREVIEW_TURN_COLORS = speakerColorMap(PREVIEW_TURNS.map((turn) => turn.speaker));

const VISUAL_CAPTION: Record<NonNullable<Release["visual"]>, string> = {
  updates: "Catch up on the latest changes.",
  filters: "Find a note by what it contains.",
  privacy: "Choose who can see your note.",
  activity: "Follow the recording from your library.",
  speakers: "See who said what, even on Auto.",
  webhook: "Send a meeting to your own tools.",
  export: "Save a meeting as a PDF.",
  "two-factor": "Sign in with a code from your phone.",
  date: "Set when a meeting happened.",
  audio: "Save a meeting’s recording.",
  copilot: "Use the Copilot subscription you already have.",
  custom: "Bring any OpenAI-compatible API.",
  share: "Share a note with the people who need it.",
  "system-audio": "Record the call, not the screen.",
  clean: "Read what was said, cleaned up.",
  meetings: "Take notes when a meeting starts.",
  search: "Search the grid, find in the note.",
  tables: "Paste a table, keep the table.",
};

function ReleaseVisual({ kind }: { kind: NonNullable<Release["visual"]> }) {
  return (
    <div className={`release-visual release-visual-${kind}`} aria-hidden="true">
      <div className="release-demo">
        {kind === "updates" && <>
          <div className="release-demo-heading"><span>What’s new</span></div>
          <div className="release-preview-updates">{latestReleases.map((release) => <div key={release.version}>
            <span className="release-version"><Tag size={13} />{release.version}</span>
            <span>{release.title}</span><ArrowUpRight size={14} />
          </div>)}</div>
        </>}
        {kind === "filters" && <>
          <div className="release-demo-heading"><span>All notes</span><small>1 of 8 notes</small></div>
          <div className="release-demo-filters">
            <span className="nd-meta is-selected"><CircleDot size={14} strokeWidth={1.6} />Summarized</span>
            <span className="nd-meta"><Building2 size={14} strokeWidth={1.6} />Any client</span>
            <span className="nd-meta"><X size={14} strokeWidth={1.8} />Clear</span>
          </div>
          <PreviewNote />
        </>}
        {kind === "privacy" && <>
          <div className="release-demo-heading"><span>A thought for later</span></div>
          <div className="release-preview-meta">
            <span className="nd-meta"><Users size={14} strokeWidth={1.7} />Design team</span>
            <div className="release-preview-visibility">
              <span className="nd-meta"><Lock size={14} strokeWidth={1.7} />Private</span>
              <div className="release-preview-menu">
                <div className={rowClass}><span className="release-preview-check" />Shared</div>
                <div className={rowClass}><span className="release-preview-check"><Check size={14} strokeWidth={2} /></span>Private</div>
              </div>
            </div>
          </div>
          <p className="release-preview-body">A few ideas to think through before our next team meeting.</p>
        </>}
        {kind === "share" && <>
          <div className="release-demo-heading"><span>Board meeting</span></div>
          <div className="release-preview-meta">
            <span className="nd-meta"><Building2 size={14} strokeWidth={1.7} />Design team</span>
            <div className="release-preview-visibility">
              <span className="nd-meta"><Users size={14} strokeWidth={1.7} />Alex, Sam</span>
              <div className="release-preview-menu release-preview-share">
                <div className="release-preview-person"><span>A</span>Alex<small>Owner</small></div>
                <div className="release-preview-person"><span>S</span>Sam<X size={12} strokeWidth={1.8} /></div>
                <div className={rowClass}><span className="release-preview-check"><Check size={14} strokeWidth={2} /></span>Only people added</div>
              </div>
            </div>
          </div>
          <p className="release-preview-body">Decisions on the budget and the hire.</p>
        </>}
        {kind === "activity" && <>
          <div className="release-demo-heading"><span>All notes</span><small>8 notes</small></div>
          <PreviewNote recording />
        </>}
        {kind === "tables" && <>
          <div className="release-demo-heading"><span>Product catch-up</span></div>
          <table className="release-preview-table">
            <thead><tr><th>Action</th><th>Owner</th><th>Due</th></tr></thead>
            <tbody>
              <tr><td>Send the <strong>updated</strong> quote</td><td>Alex</td><td>Friday</td></tr>
              <tr><td>Book a site visit</td><td>Sam</td><td>Next week</td></tr>
            </tbody>
          </table>
          <div className="release-preview-sent"><Table2 size={14} strokeWidth={1.8} />Pasted as a table</div>
        </>}
        {kind === "search" && <>
          <div className="release-demo-heading"><span>All notes</span><small>1 of 8 notes</small></div>
          <div className="release-demo-filters">
            <span className="nd-meta is-selected"><Search size={14} strokeWidth={1.6} />designs<X size={12} strokeWidth={1.8} /></span>
            <span className="nd-meta"><ArrowDownUp size={14} strokeWidth={1.6} />Newest first</span>
          </div>
          <PreviewNote body={<>Review the latest <mark className="nd-hit">designs</mark> and agree on what we want to focus on next.</>} />
          <div className="release-preview-sent"><Search size={14} strokeWidth={1.8} />Find in note: 1 of 3</div>
        </>}
        {kind === "webhook" && <>
          <div className="release-demo-heading"><span>Weekly planning</span><span className="release-preview-more"><MoreHorizontal size={16} strokeWidth={1.7} /></span></div>
          <div className="release-preview-webhook">
            <p className="release-preview-body">Launch confirmed for the 24th. Alex owns the checklist.</p>
            <div className="release-preview-menu">
              <div className={rowClass}>Export…</div>
              <div className={`${rowClass} is-active`}>Send to webhook…</div>
              <div className={rowClass}>Regenerate title</div>
            </div>
          </div>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Sent to hooks.example.com</div>
        </>}
        {kind === "export" && <>
          <div className="release-demo-heading"><span>Export note</span></div>
          <div className="release-preview-formats">
            <span>Markdown</span><span>Plain text</span><span className="is-selected">PDF</span>
          </div>
          <div className="release-preview-page">
            <strong>Weekly planning</strong>
            <em>Summary</em>
            <ul><li>Launch confirmed for the 24th</li><li>Alex owns the checklist</li></ul>
            <span className="release-preview-page-foot"><span>Weekly planning</span><span>1 / 2</span></span>
          </div>
          <div className="release-preview-sent"><FileText size={14} strokeWidth={1.8} />weekly-planning.pdf</div>
        </>}
        {kind === "audio" && <>
          <div className="release-demo-heading"><span>Save audio</span></div>
          <ul className="release-preview-takes">
            <li><span>Recording 1</span><span>32 min 10 s</span></li>
            <li><span>Recording 2</span><span>18 min 4 s</span></li>
            <li className="is-total"><span>Total</span><span>50 min 14 s</span></li>
          </ul>
          <div className="release-preview-formats"><span className="is-selected">M4A</span><span>WAV</span></div>
          <div className="release-preview-sent"><FileAudio size={14} strokeWidth={1.8} />weekly-planning.m4a</div>
        </>}
        {kind === "system-audio" && <>
          <div className="release-demo-heading"><span>Permissions</span></div>
          <ul className="release-preview-takes">
            <li><span>Microphone</span><span>Granted</span></li>
            <li><span>System audio</span><span>Granted</span></li>
            <li className="is-total"><span>Screen Recording</span><span>Not needed</span></li>
          </ul>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Recording both sides of the call</div>
        </>}
        {kind === "meetings" && <>
          <div className="release-demo-heading"><span>Notifications</span></div>
          <div className="release-preview-notices">
            <div className="release-preview-notice"><Video size={16} strokeWidth={1.7} /><span><strong>Meeting detected</strong><small>Zoom</small></span><em>Take notes</em></div>
            <div className="release-preview-notice"><Pause size={16} strokeWidth={1.7} /><span><strong>Meeting ended</strong><small>Recording paused</small></span><em>Summarize</em></div>
          </div>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Meeting 15 Sep 09:30 summarized</div>
        </>}
        {kind === "copilot" && <>
          <div className="release-demo-heading"><span>GitHub Copilot</span></div>
          <ul className="release-preview-takes">
            <li><span>Copilot CLI</span><span>Installed</span></li>
            <li><span>GitHub account</span><span>Signed in as octocat</span></li>
            <li className="is-total"><span>Model</span><span>Claude Sonnet 5.5</span></li>
          </ul>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Summary written with your Copilot subscription</div>
        </>}
        {kind === "custom" && <>
          <div className="release-demo-heading"><span>Custom endpoint</span></div>
          <ul className="release-preview-takes">
            <li><span>Base URL</span><span>openrouter.ai/api/v1</span></li>
            <li><span>Transcription</span><span>elevenlabs/scribe-v2</span></li>
            <li className="is-total"><span>Summaries</span><span>deepseek-v4.1-flash</span></li>
          </ul>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Model list and reply OK</div>
        </>}
        {kind === "two-factor" && <>
          <div className="release-demo-heading"><span>Two-factor authentication</span></div>
          <p className="release-preview-body">Enter the code from your app.</p>
          <div className="release-preview-code">{["4", "8", "2", "9", "1", "7"].map((digit, i) => <span key={i}>{digit}</span>)}</div>
          <div className="release-preview-sent"><ShieldCheck size={14} strokeWidth={1.8} />Signed in with two-factor authentication</div>
        </>}
        {kind === "date" && <>
          <div className="release-demo-heading"><span>Customer kickoff</span></div>
          <div className="release-preview-meta">
            <span className="nd-meta is-filled"><Calendar size={14} strokeWidth={1.7} />12 Mar 2024</span>
            <span className="nd-meta"><Folder size={14} strokeWidth={1.7} />Clients</span>
          </div>
          <div className="release-preview-days">{[9, 10, 11, 12, 13, 14, 15].map((day) => <span key={day} className={day === 12 ? "is-selected" : undefined}>{day}</span>)}</div>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Moved to 12 March 2024</div>
        </>}
        {kind === "clean" && <>
          <div className="release-demo-heading"><span>Product catch-up</span></div>
          <div className="release-preview-formats"><span className="is-selected">Clean</span><span>Verbatim</span></div>
          <div className="release-preview-turns">{PREVIEW_TURNS.slice(0, 3).map((turn) => <div key={turn.speaker}>
            <div className="release-preview-turn-title"><i style={{ background: PREVIEW_TURN_COLORS.get(turn.speaker) }} />{turn.speaker}</div>
            <p>{turn.text}</p>
          </div>)}</div>
        </>}
        {kind === "speakers" && <>
          <div className="release-demo-heading"><span>Product catch-up</span><small>{speakerCountLabel(PREVIEW_TURNS.length)}</small></div>
          <div className="release-preview-pickers">
            <span className="nd-meta is-filled"><Languages size={14} strokeWidth={1.6} />English<ChevronDown size={12} strokeWidth={2} /></span>
            <span className="nd-meta is-filled"><Users size={14} strokeWidth={1.6} />Auto<ChevronDown size={12} strokeWidth={2} /></span>
          </div>
          <div className="release-preview-turns">{PREVIEW_TURNS.map((turn) => <div key={turn.speaker}>
            <div className="release-preview-turn-title"><i style={{ background: PREVIEW_TURN_COLORS.get(turn.speaker) }} />{turn.speaker}<small>{turn.at}</small></div>
            <p>{turn.text}</p>
          </div>)}</div>
        </>}
      </div>
      <span className="release-visual-caption">{VISUAL_CAPTION[kind]}</span>
    </div>
  );
}

export function ReleaseNotes() {
  const { t } = useLingui();
  const [selected, setSelected] = useState<Release | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const close = useCallback(() => setSelected(null), []);
  return (
    <section className="release-section" aria-labelledby="release-heading">
      <div className="release-section-heading"><h2 id="release-heading"><Trans>What’s new</Trans></h2><span><Trans>The latest from Humla</Trans></span></div>
      <ol className="release-list">
        {latestReleases.map((release, index) => <li key={release.version}>
          <button className="release-row no-drag" onClick={() => { setLinkError(null); setSelected(release); }} aria-haspopup="dialog">
            <span className="release-version"><Tag size={13} strokeWidth={1.6} />{release.version}</span>
            <span className="release-row-copy"><span className="release-row-title">{release.title}{index === 0 && <span className="release-new"><Trans comment="Badge on the newest release">New</Trans></span>}</span><time dateTime={release.date}>{releaseDate(release.date)}</time></span>
            <ArrowUpRight size={17} className="release-arrow" />
          </button>
        </li>)}
      </ol>
      <Modal open={selected !== null} onClose={close} title={selected?.title} showHeader={false} padded={false}>
        {selected && <article className="release-post">
          <header className="release-post-bar"><span><Trans>WHAT’S NEW <span>/</span> {selected.version}</Trans></span><button className="nd-btn-icon no-drag" onClick={close} aria-label={t`Close release notes`}><X size={18} /></button></header>
          {selected.visual && <ReleaseVisual kind={selected.visual} />}
          <div className="release-post-body">
            <time dateTime={selected.date}>{releaseDate(selected.date)}</time>
            <h2>{selected.title}</h2>
            <p className="release-post-lead">{selected.summary}</p>
            {selected.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            <h3><Trans>In this release</Trans></h3>
            <ul>{selected.highlights.map((highlight) => <li key={highlight}><Check size={15} /><span>{highlight}</span></li>)}</ul>
            <h3 className="release-issues-heading"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .75a11.25 11.25 0 0 0-3.558 21.923c.563.104.768-.244.768-.542 0-.267-.01-.974-.015-1.912-3.13.68-3.79-1.508-3.79-1.508-.512-1.3-1.25-1.646-1.25-1.646-1.023-.7.078-.686.078-.686 1.13.08 1.725 1.16 1.725 1.16 1.005 1.723 2.636 1.225 3.278.937.102-.729.393-1.225.715-1.507-2.498-.284-5.124-1.249-5.124-5.562 0-1.229.439-2.233 1.16-3.02-.116-.285-.503-1.43.11-2.98 0 0 .945-.303 3.094 1.154a10.79 10.79 0 0 1 5.634 0c2.148-1.457 3.092-1.154 3.092-1.154.615 1.55.228 2.695.112 2.98.722.787 1.158 1.791 1.158 3.02 0 4.324-2.63 5.275-5.136 5.554.404.349.766 1.034.766 2.084 0 1.505-.014 2.719-.014 3.088 0 .3.203.65.774.54A11.25 11.25 0 0 0 12 .75Z" /></svg><Trans>Related Github issues</Trans></h3>
            {selected.issues.length > 0 ? <ul className="release-issues">
              {selected.issues.map((issue) => <li key={issue.url}>
                <a href={issue.url} target="_blank" rel="noopener noreferrer" onClick={(event) => {
                  if (!isTauri()) return;
                  event.preventDefault();
                  setLinkError(null);
                  void openExternal(issue.url).catch(() => setLinkError(t`Couldn’t open GitHub. Please try again.`));
                }}>
                  <span className={`release-issue-state-icon ${issue.status.toLowerCase()}`} aria-hidden="true">
                    {issue.status === "Closed" ? <CircleCheck size={18} /> : <CircleDot size={18} />}
                  </span>
                  <span className="release-issue-content">
                    <span className="release-issue-title">{issue.title}</span>
                    <span className="release-issue-meta"><span>humla {issue.reference}</span><span className={`release-issue-status ${issue.status.toLowerCase()}`}>{issue.status}</span></span>
                  </span>
                  <ArrowUpRight size={14} className="release-issue-arrow" aria-hidden="true" />
                </a>
              </li>)}
            </ul> : <p className="release-issues-empty"><Trans>No linked issues for this release.</Trans></p>}
            {linkError && <p role="alert">{linkError}</p>}
          </div>
          <footer className="release-post-footer"><span><Trans>Made for your everyday meetings.</Trans></span><button className="nd-btn no-drag" onClick={close}><Trans>Back to Humla</Trans></button></footer>
        </article>}
      </Modal>
    </section>
  );
}
