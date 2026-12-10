import { useState, type RefObject } from "react";
import { APP_LICENSE, buildDiagnostics, channelLabel, newIssueUrl, openProjectUrl, platformLabel, releasesPageUrl, webviewLabel, whatsNewTitle } from "./aboutInfo";
import { BrandMark } from "../../brand/BrandMark";
import { CURRENT_VERSION, RELEASES, issueUrl, whatsNewRelease } from "../releaseNotes/releaseNotes";

const OPEN_FAILED = "Could not open the link in the browser.";

/** About: app identity, diagnostics, license and project links. */
export function AboutSection() {
  const [message, setMessage] = useState("");
  const userAgent = navigator.userAgent;

  const copyDiagnostics = () => {
    const text = buildDiagnostics({ version: CURRENT_VERSION, userAgent });
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(() => setMessage("Diagnostics copied."), () => setMessage("Could not copy diagnostics."));
  };

  const open = (url: string) => {
    setMessage("");
    openProjectUrl(url).then((opened) => { if (!opened) setMessage(OPEN_FAILED); }, () => setMessage(OPEN_FAILED));
  };

  return <section className="settings-section settings-about" aria-labelledby="settings-section-about">
    <h3 id="settings-section-about" className="settings-sr-only">About</h3>
    <div className="settings-about-head">
      <BrandMark className="settings-app-mark" />
      <div className="settings-about-id">
        <h4>Yerminal</h4>
        <span>{`v${CURRENT_VERSION} · ${channelLabel(CURRENT_VERSION)}`}</span>
      </div>
      <button type="button" className="settings-button" onClick={copyDiagnostics}>Copy diagnostics</button>
    </div>
    <dl className="settings-facts">
      <div><dt>Platform</dt><dd>{platformLabel(userAgent)}</dd></div>
      <div><dt>Webview</dt><dd>{webviewLabel(userAgent)}</dd></div>
      <div><dt>License</dt><dd>{APP_LICENSE}</dd></div>
    </dl>
    <div className="settings-links">
      <button type="button" className="settings-link" onClick={() => open(RELEASES.repository)}>GitHub</button>
      <button type="button" className="settings-link" onClick={() => open(newIssueUrl())}>Report an issue</button>
    </div>
    <p role="status" className="settings-status">{message}</p>
  </section>;
}

/** Release: installed version, an honest update status, what's new, and the version notes view. */
export function ReleaseSection({ onOpenAllNotes, allNotesRef }: { onOpenAllNotes: () => void; allNotesRef?: RefObject<HTMLButtonElement | null> }) {
  const [error, setError] = useState("");
  const latest = whatsNewRelease(RELEASES.releases, CURRENT_VERSION);
  const listTitle = latest ? whatsNewTitle(latest, CURRENT_VERSION) : "";

  const open = (url: string) => {
    setError("");
    openProjectUrl(url).then((opened) => { if (!opened) setError(OPEN_FAILED); }, () => setError(OPEN_FAILED));
  };

  return <section className="settings-section settings-release" aria-labelledby="settings-section-release">
    <h3 id="settings-section-release">Release</h3>
    <div className="settings-release-card">
      <div className="settings-release-line">
        <span className="settings-release-status"><span className="settings-release-dot" aria-hidden="true" /><span>Installed version</span><span className="settings-release-version">{`v${CURRENT_VERSION}`}</span></span>
        <button type="button" className="settings-button" onClick={() => open(releasesPageUrl())}>Check releases on GitHub</button>
      </div>
    </div>
    <p role="status" className="settings-release-note">Yerminal does not check for updates yet. New versions are published on GitHub Releases.</p>
    {error && <p role="alert" className="settings-status">{error}</p>}
    <div className="settings-whats-new">
      {latest && latest.issues.length > 0 && <>
      <h4>{listTitle}</h4>
      <ul aria-label={listTitle}>
        {latest.issues.map((issue) => <li key={issue.number}>
          <button type="button" className="settings-issue" aria-label={`Open issue #${issue.number}`} title={`Open issue #${issue.number} on GitHub`} onClick={() => open(issueUrl(issue.number) ?? "")}>
            <span className="settings-issue-number">#{issue.number}</span>
            <span className="settings-issue-title">{issue.title}</span>
          </button>
        </li>)}
      </ul></>}
      <button ref={allNotesRef} type="button" className="settings-link" onClick={onOpenAllNotes}>All release notes</button>
    </div>
  </section>;
}
