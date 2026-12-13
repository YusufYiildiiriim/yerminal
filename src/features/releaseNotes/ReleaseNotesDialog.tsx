import { useEffect, useRef, useState } from "react";
import "./releaseNotes.css";
import { openProjectUrl } from "../settings/aboutInfo";
import { CURRENT_VERSION, openIssueUrl, issueUrl, RELEASES, type ReleaseNote } from "./releaseNotes";

import { BrandMark } from "../../brand/BrandMark";

type Props = { releases?: ReleaseNote[]; onClose: () => void };

const longDate = (date: string) => new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthDate = (date: string) => new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const when = (release: ReleaseNote) => (release.date ? longDate(release.date) : "Upcoming");

/** Version notes dialog. Opened above the workspace from the rail entry, like Help & Settings. */
export function ReleaseNotesDialog({ releases = RELEASES.releases, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [openError, setOpenError] = useState(false);
  /** The newest release starts expanded; the others open on click. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(releases.slice(0, 1).map((release) => release.version)));

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const openIssue = (number: number) => {
    const url = issueUrl(number);
    if (!url) return;
    setOpenError(false);
    openIssueUrl(url).then((opened) => setOpenError(!opened)).catch(() => setOpenError(true));
  };
  const openRepository = () => {
    setOpenError(false);
    openProjectUrl(RELEASES.repository).then((opened) => setOpenError(!opened), () => setOpenError(true));
  };
  const toggle = (version: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(version)) next.add(version);
    return next;
  });
  const installed = releases.find((release) => release.version === CURRENT_VERSION);

  return <div className="release-notes-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="release-notes-dialog" role="dialog" aria-modal="true" aria-labelledby="release-notes-heading">
      <header className="release-notes-head">
        <h2 id="release-notes-heading">Version notes</h2>
        <button ref={closeRef} type="button" className="release-notes-close" aria-label="Close version notes" title="Close (Esc)" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div className="release-notes-body">
        <div className="release-notes-product">
          <BrandMark className="release-notes-mark" />
          <div className="release-notes-product-id">
            <span className="release-notes-product-name">Yerminal</span>
            <span className="release-notes-product-meta">{"v" + CURRENT_VERSION + (installed ? " · " + when(installed) : "")}</span>
          </div>
          <button type="button" className="release-notes-ghost" onClick={openRepository}>
            <span>GitHub</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
          </button>
        </div>
        {releases.length === 0 && <p className="release-notes-empty">No release notes yet.</p>}
        <div className="release-notes-timeline">
          {releases.map((release, index) => {
            const isOpen = expanded.has(release.version);
            const count = release.issues.length;
            return <section key={release.version} className={"release-notes-release" + (isOpen ? " is-open" : " is-card")} aria-labelledby={"release-" + release.version}>
              <span className={"release-notes-node" + (index === 0 ? " is-latest" : "")} aria-hidden="true" />
              <h3 id={"release-" + release.version}>
                {isOpen
                  ? <button type="button" className="release-notes-release-head" aria-expanded="true" onClick={() => toggle(release.version)}>
                    <span>{"v" + release.version + " — " + when(release)}</span>
                    {index === 0 && <span className="release-notes-pill">Latest</span>}
                  </button>
                  : <button type="button" className="release-notes-release-head" aria-expanded="false" onClick={() => toggle(release.version)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                    <span className="release-notes-card-version">{"v" + release.version}</span>
                    <span className="release-notes-card-meta">{(release.date ? monthDate(release.date) : "Upcoming") + " · " + count + (count === 1 ? " change" : " changes")}</span>
                  </button>}
              </h3>
              {isOpen && (count === 0 ? <p className="release-notes-empty">No closed issues listed.</p> : <ul className="release-notes-issues" aria-label={"Issues closed in " + release.version}>
                {release.issues.map((issue) => <li key={issue.number}>
                  <button type="button" className="release-notes-issue" aria-label={"Open issue #" + issue.number} title={"Open issue #" + issue.number + " on GitHub"} onClick={() => openIssue(issue.number)}>
                    <span className="release-notes-issue-title">{issue.title}</span>
                    <span className="release-notes-issue-number">#{issue.number}</span>
                  </button>
                </li>)}
              </ul>)}
            </section>;
          })}
        </div>
        {openError && <p className="release-notes-error" role="status">Could not open the link in the browser.</p>}
      </div>
      <footer className="release-notes-foot">
        <span>Release notes are read from releases.json</span>
        <button type="button" className="release-notes-done" onClick={onClose}>Done</button>
      </footer>
    </section>
  </div>;
}
