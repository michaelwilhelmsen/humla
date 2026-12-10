import { useCallback, useState } from "react";
import { ArrowUpRight, Check, CircleCheck, CircleDot, Tag, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { Trans, useLingui } from "@lingui/react/macro";
import { latestReleases, type Release } from "../content/releases";
import { ReleaseVisual } from "../content/releaseVisuals";
import { intlLocale } from "../lib/locale";
import { Modal } from "../pages/settings/components/Modal";
import "../styles/releases.css";

// English keeps the day-first date the release notes were written with.
function releaseDate(date: string) {
  const locale = intlLocale() === "en" ? "en-GB" : intlLocale();
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, {
    day: "numeric", month: "short", year: "numeric",
  });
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
