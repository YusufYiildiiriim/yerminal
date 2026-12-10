import { BrandMark } from "../../brand/BrandMark";
import { formatLastUsed } from "./workspaceMatch";
import "./workspace-ui.css";

export type WelcomeRecent = { id: string; name: string; path: string; lastUsedAt?: number };

const FolderGlyph = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>;

// First-run screen for a workspace with no folders and no terminals. Shown in place of the empty terminal placeholder.
// The Recent list shows only when the caller supplies saved workspaces and a way to open one.
export function WelcomeScreen({ onOpenFolder, onOpenWorkspace, onNewTerminal, recent = [], onOpenRecent }: { onOpenFolder: () => void; onOpenWorkspace: () => void; onNewTerminal?: () => void; recent?: WelcomeRecent[]; onOpenRecent?: (id: string) => void }) {
  const rows = onOpenRecent ? recent.slice(0, 3) : [];
  return <section className="ws-welcome" aria-labelledby="ws-welcome-title">
    <div className="ws-welcome-inner">
      <div className="ws-welcome-intro">
        <BrandMark className="ws-welcome-mark" />
        <h1 id="ws-welcome-title">Start with a folder</h1>
        <p>Yerminal groups terminals, editor and Git around one folder.</p>
        <div className="ws-welcome-actions">
          <button className="ws-welcome-primary" type="button" onClick={onOpenFolder}>Open folder…</button>
          <button type="button" onClick={onOpenWorkspace}>Open workspace</button>
          {onNewTerminal && <button type="button" onClick={onNewTerminal}>New Terminal</button>}
        </div>
      </div>
      {rows.length > 0 && <div className="ws-welcome-recent">
        <div className="ws-welcome-label">Recent</div>
        <div className="ws-welcome-recent-list">
          {rows.map((item) => <button key={item.id} className="ws-welcome-recent-row" type="button" onClick={() => onOpenRecent?.(item.id)}>
            <span className="ws-welcome-recent-main">
              <FolderGlyph />
              <span className="ws-welcome-recent-name">{item.name}</span>
              <span className="ws-welcome-recent-path">{item.path}</span>
            </span>
            {item.lastUsedAt !== undefined && <span className="ws-welcome-recent-time">{formatLastUsed(item.lastUsedAt, Date.now())}</span>}
          </button>)}
        </div>
      </div>}
      <div className="ws-welcome-hint">Ctrl+P Go to file · Ctrl+Shift+T New terminal</div>
    </div>
  </section>;
}
