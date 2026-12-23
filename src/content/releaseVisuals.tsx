// The illustrations that go with release notes. Like the notes, they stay in
// English.
import type { ReactNode } from "react";
import { ArrowDownUp, ArrowUpRight, Calendar, Check, ChevronDown, CircleCheck, CircleDot, Building2, FileAudio, FileText, Folder, Languages, Lock, MoreHorizontal, Pause, Search, ShieldCheck, Table2, Tag, Users, Video, X } from "lucide-react";
import { latestReleases, type Release } from "./releases";
import { speakerCountLabel } from "../lib/speakerCount";
import { speakerColorMap } from "../components/SpeakerLabels";
import { rowClass } from "../components/ui/surface";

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
  languages: "Humla in your language.",
  calendar: "Take notes for the meetings on your calendar.",
};

export function ReleaseVisual({ kind }: { kind: NonNullable<Release["visual"]> }) {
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
        {kind === "languages" && <>
          <div className="release-demo-heading"><span>Settings</span></div>
          <ul className="release-preview-takes">
            <li><span>Interface language</span><span>简体中文</span></li>
            <li><span>Norwegian</span><span>Pianissimo</span></li>
            <li className="is-total"><span>Other languages</span><span>Parakeet TDT v3</span></li>
          </ul>
          <div className="release-preview-sent"><Languages size={14} strokeWidth={1.8} />English, Norsk bokmål, 简体中文</div>
        </>}
        {kind === "calendar" && <>
          <div className="release-demo-heading"><span>Up next</span><small>Today</small></div>
          <ul className="release-preview-takes">
            <li><span>Weekly planning</span><span>09:30–10:00</span></li>
            <li><span>Site visit</span><span>13:00–14:30</span></li>
          </ul>
          <div className="release-preview-notices">
            <div className="release-preview-notice"><Calendar size={16} strokeWidth={1.7} /><span><strong>Take notes for Weekly planning?</strong></span><em>Take notes</em></div>
          </div>
          <div className="release-preview-sent"><CircleCheck size={14} strokeWidth={1.8} />Recording into Weekly planning</div>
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
