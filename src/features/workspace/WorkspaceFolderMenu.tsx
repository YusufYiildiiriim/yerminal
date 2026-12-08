import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import type { RepositoryInfo } from "../git/repositoryEntries";
import type { TerminalWorkspace } from "../terminal/terminalTypes";
import { handleMenuNavigationKey } from "./menuKeyboard";
import { isolatedMenuEvents, menuPortalHost, useAnchoredMenu } from "./anchoredMenu";
import "./workspace-folder-menu.css";

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function folderCount(count: number): string {
  return `${count} folder${count === 1 ? "" : "s"}`;
}

const FolderGlyph = () => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;

const Icon = ({ d }: { d: string[] }) => <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{d.map((path) => <path key={path} d={path} />)}</svg>;
const LAYERS = ["M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z", "m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65", "m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"];
const PLUS = ["M5 12h14", "M12 5v14"];
const FOLDER_OPEN = ["m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"];
const PENCIL = ["M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .62.62l4.352-1.32a2 2 0 0 0 .83-.5z"];
const CLOSE = ["M18 6 6 18", "m6 6 12 12"];
const CHEVRON_DOWN = ["m6 9 6 6 6-6"];
const CHECK = ["M20 6 9 17l-5-5"];

/** One folder row's branch badge: the real branch from the repository, nothing when the folder is not a repository. */
function useFolderBranches(folders: string[], enabled: boolean): Record<string, string> {
  const [branches, setBranches] = useState<Record<string, string>>({});
  const key = folders.join("\u0000");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    for (const folder of folders) {
      void invoke<RepositoryInfo | null>("git_repository_info", { path: folder })
        .then((info) => { if (!cancelled && info?.branch) setBranches((current) => ({ ...current, [folder]: info.branch })); })
        .catch(() => undefined);
    }
    return () => { cancelled = true; };
    // `key` stands for the folder list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return branches;
}

/**
 * The folder button at the bottom of the terminals sidebar and its popover: the workspace list, the workspace actions
 * and the folders of the active workspace. The popover is drawn in the app shell so no panel can clip it.
 */
export function WorkspaceFolderMenu({ workspaces, activeId, folders, activePath, onActivateWorkspace, onCreateWorkspace, onOpenFolder, onOpenWorkspace, onRenameWorkspace, onDeleteWorkspace, onAddFolder, onActivateFolder, onRemoveFolder, onOpenTerminalHere }: {
  workspaces: TerminalWorkspace[]; activeId: string; folders: string[]; activePath: string;
  onActivateWorkspace: (id: string) => void; onCreateWorkspace: () => void; onOpenFolder: () => void; onOpenWorkspace: () => void;
  onRenameWorkspace: () => void; onDeleteWorkspace: () => void; onAddFolder: () => void;
  onActivateFolder: (path: string) => void; onRemoveFolder: (path: string) => void; onOpenTerminalHere: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dismiss = useCallback(() => setOpen(false), []);
  useAnchoredMenu(open, triggerRef, menuRef, dismiss);
  // Stitch switcher: the open menu sits over the top of the sidebar, below a WORKSPACE heading and the selector.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const body = triggerRef.current?.closest<HTMLElement>(".ts-body");
    if (!open || !menu || !body) return;
    const rect = body.getBoundingClientRect();
    menu.style.left = `${rect.left + 8}px`;
    menu.style.top = `${rect.top + 8}px`;
    menu.style.width = `${rect.width - 16}px`;
    menu.style.maxHeight = `${window.innerHeight - rect.top - 16}px`;
  }, [open]);
  const branches = useFolderBranches(folders, open);
  const active = workspaces.find((workspace) => workspace.id === activeId) ?? workspaces[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (menuRef.current?.contains(document.activeElement)) handleMenuNavigationKey(event, menuRef.current, () => setOpen(false));
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    menuRef.current?.querySelector<HTMLButtonElement>("button[role='menuitem']:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const choose = (action: () => void) => () => { setOpen(false); triggerRef.current?.focus(); action(); };

  return <>
    <button ref={triggerRef} className="wfm-trigger" type="button" data-workspace-id={activeId} aria-label={`Workspace ${active?.name ?? ""}`} title="Workspace and folders" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <FolderGlyph />
      <span className="wfm-trigger-name">{active?.name ?? "Workspace"}</span>
    </button>
    {open && createPortal(<div ref={menuRef} className="wfm-menu" role="menu" aria-label="Workspace" {...isolatedMenuEvents}>
      <div className="wfm-heading">Workspace</div>
      <button className="wfm-selector" type="button" role="menuitem" aria-label="Collapse workspace switcher" onClick={() => { setOpen(false); triggerRef.current?.focus(); }}>
        <span className="wfm-selector-name"><Icon d={LAYERS} /><span className="wfm-label">{active?.name ?? "Workspace"}</span></span>
        <span className="wfm-selector-side"><span className="wfm-meta">{folderCount(folders.length)}</span><Icon d={CHEVRON_DOWN} /></span>
      </button>
      <div className="wfm-panel">
        <div className="wfm-list wfm-workspace-list">{workspaces.map((workspace) => <button key={workspace.id} className="wfm-item wfm-workspace" type="button" role="menuitem" aria-current={workspace.id === activeId ? "true" : undefined} onClick={choose(() => onActivateWorkspace(workspace.id))}>
          <span className="wfm-label">{workspace.name}</span>
          {workspace.id === activeId && <span className="wfm-check" aria-hidden="true"><Icon d={CHECK} /></span>}
        </button>)}</div>
        <div className="wfm-separator" role="separator" />
        <button className="wfm-item wfm-action" type="button" role="menuitem" onClick={choose(onCreateWorkspace)}><Icon d={PLUS} /><span className="wfm-label">New workspace…</span></button>
        <button className="wfm-item wfm-action" type="button" role="menuitem" onClick={choose(onOpenFolder)}><Icon d={FOLDER_OPEN} /><span className="wfm-label">Open folder…</span></button>
        <button className="wfm-item wfm-action" type="button" role="menuitem" onClick={choose(onOpenWorkspace)}><Icon d={LAYERS} /><span className="wfm-label">Open workspace…</span></button>
        <button className="wfm-item wfm-action" type="button" role="menuitem" onClick={choose(onRenameWorkspace)}><Icon d={PENCIL} /><span className="wfm-label">Rename workspace</span></button>
        <button className="wfm-item wfm-action" type="button" role="menuitem" disabled={workspaces.length <= 1} title={workspaces.length <= 1 ? "A workspace is always kept" : undefined} onClick={choose(onDeleteWorkspace)}><Icon d={CLOSE} /><span className="wfm-label">Close workspace</span></button>
      </div>
      <div className="wfm-heading wfm-folders-heading"><span>Folders</span><span className="wfm-meta">{folders.length}</span></div>
      <div className="wfm-list wfm-folder-list">{folders.map((folder) => <div key={folder} className="wfm-folder" data-active={folder === activePath ? "true" : undefined}>
        <button className="wfm-item wfm-folder-select" type="button" role="menuitem" title={folder} onClick={choose(() => onActivateFolder(folder))}>
          <FolderGlyph />
          <span className="wfm-label">{folderName(folder)}</span>
          {branches[folder] && <span className="wfm-branch">git · {branches[folder]}</span>}
        </button>
        <button className="wfm-icon" type="button" role="menuitem" aria-label={`Open terminal in ${folderName(folder)}`} title="Open terminal here" onClick={choose(() => onOpenTerminalHere(folder))}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 17l6-6-6-6M12 19h8" /></svg>
        </button>
        <button className="wfm-icon" type="button" role="menuitem" aria-label={`Remove ${folderName(folder)} from this workspace`} title="Remove folder" onClick={choose(() => onRemoveFolder(folder))}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>)}</div>
      <button className="wfm-add" type="button" role="menuitem" onClick={choose(onAddFolder)}>+ Add folder to workspace</button>
    </div>, menuPortalHost())}
  </>;
}
