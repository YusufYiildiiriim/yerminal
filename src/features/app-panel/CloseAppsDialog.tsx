import { useEffect, useRef } from "react";
import type { CloseChoice } from "./closeApps";
import "./close-apps-dialog.css";

export type CloseTerminalItem = { id: string; name: string; folder: string | null; /** When the terminal opened (ms); absent for restored or unknown ones. */ openedAt?: number };
export type CloseUnsavedItem = { id: string; name: string; /** Folder relative to the workspace root ("src/app"); empty at the root. */ folder?: string };

/** "41 min", "1 h 12 min" (close-warnings.html); under a minute reads "< 1 min". */
export function formatElapsed(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

type Props = {
  terminals: readonly CloseTerminalItem[];
  apps: readonly string[];
  unsaved: readonly CloseUnsavedItem[];
  onChoose: (choice: CloseChoice) => void;
  /** Saves one unsaved file (its row's Save). */
  onSave?: (tabId: string) => void;
  /** Saves every unsaved file, then closes (Save all and close). */
  onSaveAll?: () => void;
};

/**
 * Close warnings (reference close-warnings.html): running terminals, hosted apps and unsaved files are named
 * before Yerminal closes. Cancel is focused first, so Enter never stops a process by accident; Escape cancels.
 */
export function CloseAppsDialog({ terminals, apps, unsaved, onChoose, onSave, onSaveAll }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onChoose("cancel");
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onChoose]);

  return <div className="close-apps-backdrop">
    <section className="close-apps-dialog" role="dialog" aria-modal="true" aria-labelledby="close-apps-title" aria-describedby="close-apps-description">
      <div className="close-apps-heading">
        <h2 id="close-apps-title"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg>Close Yerminal?</h2>
        <p id="close-apps-description">Closing stops running processes and discards unsaved edits.</p>
      </div>
      {terminals.length > 0 && <div className="close-apps-section">
        <div className="close-apps-label">Running terminals ({terminals.length})</div>
        {terminals.map((terminal) => <div className="close-apps-row" key={terminal.id}>
          <span className="close-apps-dot" aria-hidden="true" />
          <span className="close-apps-name">{terminal.name}</span>
          {terminal.openedAt !== undefined && <span className="close-apps-elapsed">{formatElapsed(Date.now() - terminal.openedAt)}</span>}
          {terminal.folder && <span className="close-apps-path">{terminal.folder}</span>}
        </div>)}
        <div className="close-apps-note">Child processes will be stopped.</div>
      </div>}
      {apps.length > 0 && <div className="close-apps-section">
        <div className="close-apps-label">Hosted apps ({apps.length})</div>
        {apps.map((app) => <div className="close-apps-row" key={app}>
          <span className="close-apps-dot" aria-hidden="true" />
          <span className="close-apps-name">{app}</span>
        </div>)}
      </div>}
      {unsaved.length > 0 && <div className="close-apps-section">
        <div className="close-apps-label">Unsaved files ({unsaved.length})</div>
        {unsaved.map((file) => <div className="close-apps-row" key={file.id}>
          <span className="close-apps-dot close-apps-dot-unsaved" aria-hidden="true" />
          <span className="close-apps-name">{file.name}</span>
          {file.folder && <span className="close-apps-path">{file.folder}</span>}
          <button type="button" className="close-apps-save" onClick={() => onSave?.(file.id)}>Save</button>
        </div>)}
      </div>}
      <footer className="close-apps-actions">
        <button ref={cancelRef} type="button" className="close-apps-cancel" onClick={() => onChoose("cancel")}>Cancel</button>
        {apps.length > 0 && <button type="button" onClick={() => onChoose("keep-apps")}>Keep apps open</button>}
        {unsaved.length > 0 && <button type="button" onClick={() => onSaveAll?.()}>Save all and close</button>}
        <button type="button" className="close-apps-danger" onClick={() => onChoose("close-apps")}>Close anyway</button>
      </footer>
    </section>
  </div>;
}
