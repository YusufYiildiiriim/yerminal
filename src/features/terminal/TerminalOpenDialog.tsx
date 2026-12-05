import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { normalizeTerminalName, TERMINAL_NAME_MAX_LENGTH, type TerminalGroupChoice, type TerminalOpenAsk, type TerminalOpenChoice } from "./terminalOpenTarget";
import "./terminal-open-dialog.css";

/** Directory listing entry as returned by the existing list_workspace_directory command (only folders are used here). */
type DirectoryEntry = { name: string; path: string; isDir: boolean };
type SubfolderEntry = { name: string; path: string };

type Props = {
  ask: TerminalOpenAsk;
  folders: readonly string[];
  initialFolder: string | null;
  groups: readonly { id: string; name: string }[];
  activeGroupId: string;
  /** The group the entry point already knows (folder-only prompts); null when the group is chosen here. */
  fixedGroupId?: string | null;
  /** The automatic name for a group (null = a new group), shown as the name field's placeholder. */
  automaticNameFor: (groupId: string | null) => string;
  onBrowse: () => Promise<string | null>;
  onConfirm: (choice: TerminalOpenChoice) => void;
  onCancel: () => void;
};

const NEW_GROUP = "__new__";

/** Asked before a terminal opens when "Use defaults when opening a terminal" is off. Cancel opens nothing. */
export function TerminalOpenDialog({ ask, folders, initialFolder, groups, activeGroupId, fixedGroupId = null, automaticNameFor, onBrowse, onConfirm, onCancel }: Props) {
  const titleId = useId();
  const [folderList, setFolderList] = useState<string[]>(() => [...folders]);
  const [folder, setFolder] = useState<string | null>(initialFolder ?? folders[0] ?? null);
  const [groupChoice, setGroupChoice] = useState<string>(activeGroupId);
  const [newName, setNewName] = useState("");
  const [terminalName, setTerminalName] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [subfolders, setSubfolders] = useState<Record<string, SubfolderEntry[]>>({});
  const [loadingFolders, setLoadingFolders] = useState<Record<string, boolean>>({});
  const [failedFolders, setFailedFolders] = useState<Record<string, boolean>>({});
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { confirmRef.current?.focus(); }, []);

  const browse = async () => {
    const picked = await onBrowse();
    if (!picked) return;
    setFolderList((current) => (current.includes(picked) ? current : [...current, picked]));
    setFolder(picked);
  };

  // Subfolders are listed on first expand only. The top-level folder is the listing root, so the
  // command's scope check accepts every folder shown under it.
  const loadSubfolders = async (root: string, path: string) => {
    setLoadingFolders((current) => ({ ...current, [path]: true }));
    setFailedFolders((current) => ({ ...current, [path]: false }));
    try {
      if (!isTauri()) throw new Error("File browsing is available in the desktop app.");
      const entries = await invoke<DirectoryEntry[]>("list_workspace_directory", { root, path });
      const folders = entries.filter((entry) => entry.isDir).map((entry) => ({ name: entry.name, path: entry.path }));
      setSubfolders((current) => ({ ...current, [path]: folders }));
    } catch {
      setFailedFolders((current) => ({ ...current, [path]: true }));
    } finally {
      setLoadingFolders((current) => ({ ...current, [path]: false }));
    }
  };

  const toggleFolder = (root: string, path: string) => {
    const open = Boolean(expandedFolders[path]);
    setExpandedFolders((current) => ({ ...current, [path]: !open }));
    if (!open && !subfolders[path] && !loadingFolders[path]) void loadSubfolders(root, path);
  };

  // Arrow keys expand and collapse; Up and Down keep the radio group's native selection movement.
  const onFolderKeyDown = (event: KeyboardEvent<HTMLInputElement>, root: string, path: string) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const open = Boolean(expandedFolders[path]);
    if (event.key === "ArrowRight" && !open) toggleFolder(root, path);
    if (event.key === "ArrowLeft" && open) toggleFolder(root, path);
  };

  // One folder row, then (when expanded) its subfolders indented beneath it, recursively.
  const renderFolder = (root: string, path: string, name: string, depth: number): ReactElement[] => {
    const open = Boolean(expandedFolders[path]);
    const children = subfolders[path];
    const rows = [<div className="terminal-open-folder-row" key={path} style={{ paddingLeft: depth * 14 }}>
      <button className={`terminal-open-chevron${open ? " is-open" : ""}`} type="button" tabIndex={-1} aria-label={`${open ? "Collapse" : "Expand"} ${path}`} aria-expanded={open} onClick={() => toggleFolder(root, path)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" /></svg>
      </button>
      <label className="terminal-open-option">
        <input type="radio" name="terminal-open-folder" value={path} checked={folder === path} onChange={() => setFolder(path)} onKeyDown={(event) => onFolderKeyDown(event, root, path)} />
        <span title={path}>{name}</span>
      </label>
    </div>];
    if (!open) return rows;
    const indent = { paddingLeft: (depth + 1) * 14 };
    if (!children && loadingFolders[path]) rows.push(<p className="terminal-open-status" key={`${path}#status`} style={indent}>Loading…</p>);
    else if (!children && failedFolders[path]) rows.push(<p className="terminal-open-status" key={`${path}#status`} style={indent}>Could not read this folder</p>);
    else if (children?.length === 0) rows.push(<p className="terminal-open-status" key={`${path}#status`} style={indent}>No subfolders</p>);
    else children?.forEach((child) => rows.push(...renderFolder(root, child.path, child.name, depth + 1)));
    return rows;
  };

  const confirm = () => {
    const group: TerminalGroupChoice | null = !ask.group ? null
      : groupChoice === NEW_GROUP ? { kind: "new", name: newName.trim() }
      : { kind: "existing", id: groupChoice };
    const name = normalizeTerminalName(terminalName);
    onConfirm({ folder: ask.folder ? folder : null, group, ...(name ? { name } : {}) });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  // Enter in the name field confirms, as long as a folder is chosen when the prompt asks for one.
  const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!ask.folder || folder) confirm();
  };

  // The group the new terminal will land in: the chosen one, the fixed one, or the active one. A new group has no terminals yet.
  const targetGroupId = ask.group ? (groupChoice === NEW_GROUP ? null : groupChoice) : (fixedGroupId ?? activeGroupId);

  return <div className="terminal-open-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section className="terminal-open-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{ask.folder && !ask.group ? "Terminal Folder" : "Open terminal"}</h2>
      {ask.folder && <fieldset className="terminal-open-group">
        <legend>Folder</legend>
        <div className="terminal-open-options">
          {folderList.flatMap((path) => renderFolder(path, path, path, 0))}
        </div>
        <button className="terminal-open-browse" type="button" aria-label="Browse for a folder" onClick={() => void browse()}>Browse…</button>
      </fieldset>}
      {ask.group && <fieldset className="terminal-open-group">
        <legend>Group</legend>
        <div className="terminal-open-options">
          {groups.map((group) => <label className="terminal-open-option" key={group.id}>
            <input type="radio" name="terminal-open-group" value={group.id} checked={groupChoice === group.id} onChange={() => setGroupChoice(group.id)} />
            <span>{group.name}{group.id === activeGroupId ? " (active)" : ""}</span>
          </label>)}
          <label className="terminal-open-option">
            <input type="radio" name="terminal-open-group" value={NEW_GROUP} checked={groupChoice === NEW_GROUP} onChange={() => setGroupChoice(NEW_GROUP)} />
            <span>New group</span>
          </label>
        </div>
        {groupChoice === NEW_GROUP && <input className="terminal-open-name" type="text" aria-label="New group name" placeholder="Terminal name" maxLength={80} value={newName} onChange={(event) => setNewName(event.currentTarget.value)} />}
      </fieldset>}
      <label className="terminal-open-field">
        <span>Name (optional)</span>
        <input className="terminal-open-name" type="text" aria-label="Terminal name" placeholder={automaticNameFor(targetGroupId)} maxLength={TERMINAL_NAME_MAX_LENGTH} autoComplete="off" value={terminalName} onChange={(event) => setTerminalName(event.currentTarget.value)} onKeyDown={onNameKeyDown} />
      </label>
      <footer className="terminal-open-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button ref={confirmRef} className="is-primary" type="button" onClick={confirm} disabled={ask.folder && !folder}>Open terminal</button>
      </footer>
    </section>
  </div>;
}
