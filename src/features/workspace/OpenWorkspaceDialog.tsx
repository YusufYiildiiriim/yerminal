import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TerminalWorkspace } from "../terminal/terminalTypes";
import { filterWorkspaces, formatLastUsed } from "./workspaceMatch";
import "./workspace-ui.css";

// Portalled into the app shell, not document.body: the theme tokens live on .app-shell[data-theme].
// Modal list of saved workspaces. Enter opens the highlighted row, arrows move, Escape closes.
// Tab stays inside the dialog. Focus returns to the element that opened it only on Escape, Cancel or a selection.
export function OpenWorkspaceDialog({ workspaces, activeId, onOpen, onClose, onCreate, onRename, onDelete }: { workspaces: TerminalWorkspace[]; activeId: string; onOpen: (id: string) => void; onClose: () => void; onCreate?: () => void; onRename?: (id: string) => void; onDelete?: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(() => Math.max(0, workspaces.findIndex((workspace) => workspace.id === activeId)));
  const dialogRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The opener is read during the first render, before any effect runs. StrictMode replays mount effects, and by the
  // second replay focus already sits in the search box, which is unmounted on close. Capturing it in an effect would lose the opener.
  const [opener] = useState<Element | null>(() => document.activeElement);
  const previousRef = useRef<Element | null>(opener);
  const visible = useMemo(() => filterWorkspaces(workspaces, query), [workspaces, query]);
  const position = Math.min(index, Math.max(0, visible.length - 1));
  const highlighted = visible[position] ?? null;
  const listId = useId();
  // The app shell exists once the page is mounted, so the portal target is read after mount, not during render.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(document.querySelector<HTMLElement>(".app-shell") ?? document.body); }, []);

  // The window listener is installed once; it reads the latest values through this ref.
  const latest = useRef({ visible, position, onOpen, onClose, onCreate });
  latest.current = { visible, position, onOpen, onClose, onCreate };

  const finish = (action: (handlers: typeof latest.current) => void) => {
    const previous = previousRef.current;
    previousRef.current = null;
    action(latest.current);
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
  };

  useEffect(() => { if (host) searchRef.current?.focus(); }, [host]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { visible: rows, position: current } = latest.current;
      // Ctrl+N starts a new workspace: the dialog closes and the create action runs.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        event.stopPropagation();
        finish((handlers) => handlers.onCreate?.());
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish((handlers) => handlers.onClose());
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const next = current + (event.key === "ArrowDown" ? 1 : -1);
        setIndex(Math.min(Math.max(0, next), Math.max(0, rows.length - 1)));
        return;
      }
      if (event.key === "Enter") {
        // A focused button keeps its own Enter behaviour (Cancel, Open).
        if (event.target instanceof HTMLButtonElement) return;
        const target = rows[current];
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        finish((handlers) => handlers.onOpen(target.id));
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("input, button:not(:disabled)") ?? []);
      if (focusable.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const at = focusable.indexOf(document.activeElement as HTMLElement);
      const last = focusable.length - 1;
      const next = event.shiftKey ? (at <= 0 ? last : at - 1) : (at === -1 || at === last ? 0 : at + 1);
      focusable[next].focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // finish only touches refs, so the listener needs no re-subscription.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.querySelector<HTMLElement>(".ws-dialog-row.active")?.scrollIntoView?.({ block: "nearest" });
  }, [highlighted?.id]);

  return host ? createPortal(<div className="ws-dialog-backdrop">
    <section ref={dialogRef} className="ws-dialog" role="dialog" aria-modal="true" aria-labelledby="ws-open-title">
      <header className="ws-dialog-head">
        <h2 id="ws-open-title">Open workspace</h2>
        <button className="ws-dialog-close" type="button" aria-label="Close" title="Close" onClick={() => finish((handlers) => handlers.onClose())}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg></button>
      </header>
      <div className="ws-dialog-body">
        <div className="ws-dialog-search">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
          <input ref={searchRef} type="search" role="searchbox" aria-label="Search workspaces" aria-controls={listId} aria-activedescendant={highlighted ? `${listId}-${position}` : undefined} placeholder="Search workspaces" autoComplete="off" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setIndex(0); }} />
        </div>
        <div id={listId} className="ws-dialog-list" role="listbox" aria-label="Saved workspaces">
          {visible.length === 0 && <p className="ws-dialog-empty">No workspaces match</p>}
          {visible.map((workspace, row) => {
            const active = row === position;
            const folders = workspace.folderPaths.length;
            const groups = workspace.groups.length;
            const terminals = workspace.terminalIds.length;
            const counts = `${folders} folder${folders === 1 ? "" : "s"} · ${groups} group${groups === 1 ? "" : "s"} · ${terminals} terminal${terminals === 1 ? "" : "s"}`;
            return <div key={workspace.id} id={`${listId}-${row}`} role="option" aria-selected={active} tabIndex={-1} className={"ws-dialog-row" + (active ? " active" : "")} onMouseEnter={() => setIndex(row)} onClick={() => finish((handlers) => handlers.onOpen(workspace.id))}>
              <div className="ws-dialog-line">
                <div className="ws-dialog-main">
                  <svg className="ws-dialog-layers" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z" /><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65" /><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65" /></svg>
                  <span className="ws-dialog-text">
                    <span className="ws-dialog-name">{workspace.name}</span>
                    <span className="ws-dialog-meta">{counts}</span>
                  </span>
                </div>
                <div className="ws-dialog-side">
                  {workspace.lastUsedAt !== undefined && <span className="ws-dialog-last">{formatLastUsed(workspace.lastUsedAt, Date.now())}</span>}
                  <div className="ws-dialog-row-actions">
                    <button type="button" aria-label="Rename workspace" title="Rename" onClick={(event) => { event.stopPropagation(); onRename?.(workspace.id); }}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /></svg></button>
                    <button className="ws-dialog-delete" type="button" aria-label="Delete workspace" title="Delete" onClick={(event) => { event.stopPropagation(); onDelete?.(workspace.id); }}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></svg></button>
                  </div>
                </div>
              </div>
              {active && <span className="ws-dialog-folder-lines">{workspace.folderPaths.length > 0 ? workspace.folderPaths.map((path) => <span key={path} className="ws-dialog-folders" title={path}>{path}</span>) : <span className="ws-dialog-folders">No folders</span>}</span>}
            </div>;
          })}
        </div>
        <div className="ws-dialog-new">
          <button type="button" onClick={() => onCreate?.()}>
            <span className="ws-dialog-new-label"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14" /><path d="M12 5v14" /></svg>New workspace</span>
            <kbd>Ctrl+N</kbd>
          </button>
        </div>
      </div>
      <footer className="ws-dialog-foot">
        <span className="ws-dialog-hint">Enter open · Ctrl+N new</span>
        <div className="ws-dialog-actions">
          <button type="button" onClick={() => finish((handlers) => handlers.onClose())}>Cancel</button>
          <button className="ws-dialog-primary" type="button" disabled={!highlighted} onClick={() => { if (highlighted) finish((handlers) => handlers.onOpen(highlighted.id)); }}>Open</button>
        </div>
      </footer>
    </section>
  </div>, host) : null;
}
