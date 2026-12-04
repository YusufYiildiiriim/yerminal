import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { FolderContextMenu, type FolderContextMenuAction, type FolderContextMenuTarget } from "../explorer/FolderContextMenu";
import { WorkspaceTreeNode } from "../explorer/WorkspaceTreeNode";
import { useWorkspaceTree } from "../explorer/useWorkspaceTree";
import type { WorkspaceEntry } from "../explorer/workspaceTree";
import { useTerminalGroupDrag } from "../terminal/useTerminalGroupDrag";
import { terminalMenuItems } from "../terminal/terminalLayoutTree";
import type { TerminalGroup } from "../terminal/terminalWorkspaceActions";
import type { TerminalSession, TerminalWorkspace } from "../terminal/terminalTypes";
import { FloatingTerminalModeToggle } from "../terminal/FloatingTerminalLayoutControls";
import type { TerminalLayoutMode } from "../terminal/floatingTerminalLayout";
import { GroupHeaderAddButton, GroupRowAddButton } from "../terminal/TerminalGroupAddButtons";
import { TerminalSidebarName, TerminalSidebarNameEditor } from "../terminal/TerminalSidebarName";
import { AgentUsagePanel } from "../agent-usage/AgentUsagePanel";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import type { EditorLayoutMode } from "../editor/floatingEditorLayout";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import { FolderPath } from "./FolderPath";
import { PointerMenu, type PointerMenuTarget } from "./PointerMenu";
import { NewEntryInput } from "./NewEntryInput";

export function WorkspacePanel({ toolSwitch, mode, terminalLayoutMode, onChangeTerminalLayoutMode, activeTerminalGroupName, editorLayoutMode, onChangeEditorLayoutMode, onGoToFile, onCreateEditorGroup, workspaces, activeWorkspaceId, onActivateWorkspace, onCreateWorkspace, onRenameWorkspace, onDeleteWorkspace, folders, activePath, onAdd, onActivate, onRemove, onOpenFile, onFolderContextAction, refreshRequest, collapseOtherFolders, terminalGroups, activeTerminalGroupId, activeTerminalId, terminals, onCreateTerminalGroup, onCloseTerminalGroup, onDeleteTerminalGroup, onRenameTerminalGroup, onSelectTerminalGroup, onSelectTerminal, onAddTerminal, onAddTerminalToGroup, agentUsageEnabled, terminalUsageOpen, onToggleTerminalUsage, onRenameTerminal, onRenameTerminalName, onMoveTerminal, onCloseTerminal }: { toolSwitch: ReactElement; mode: "terminal" | "files"; terminalLayoutMode: TerminalLayoutMode; onChangeTerminalLayoutMode: (mode: TerminalLayoutMode) => void; activeTerminalGroupName: string; editorLayoutMode: EditorLayoutMode; onChangeEditorLayoutMode: (mode: EditorLayoutMode) => void; onGoToFile: () => void; onCreateEditorGroup: () => void; workspaces: TerminalWorkspace[]; activeWorkspaceId: string; onActivateWorkspace: (id: string) => void; onCreateWorkspace: () => void; onRenameWorkspace: () => void; onDeleteWorkspace: () => void; folders: string[]; activePath: string; onAdd: () => void; onActivate: (path: string) => void; onRemove: (path: string) => void; onOpenFile: (root: string, entry: WorkspaceEntry) => void; onFolderContextAction: (action: FolderContextMenuAction, target: { root: string; path: string; isWorkspaceRoot: boolean; name?: string }) => void; refreshRequest: { root: string; path: string; nonce: number } | null; collapseOtherFolders: boolean; terminalGroups: TerminalGroup[]; activeTerminalGroupId: string; activeTerminalId: string; terminals: TerminalSession[]; onCreateTerminalGroup: () => void; onCloseTerminalGroup: (groupId: string) => void; onDeleteTerminalGroup: (groupId: string) => void; onRenameTerminalGroup: (workspaceId: string, groupId: string, name: string) => void; onSelectTerminalGroup: (groupId: string) => void; onSelectTerminal: (groupId: string, terminalId: string) => void; onAddTerminal: () => void;
  /** A group row's add button: the group is known, so only the folder is asked (defaults off). */
  onAddTerminalToGroup: (groupId: string) => void; agentUsageEnabled: boolean; terminalUsageOpen: boolean; onToggleTerminalUsage: () => void; onRenameTerminal: (groupId: string, terminal: TerminalSession) => void; onRenameTerminalName: (terminalId: string, name: string) => void; onMoveTerminal: (terminalId: string, groupId: string) => void; onCloseTerminal: (terminalId: string) => void }) {
  const { expandedPaths, entriesByPath, loadingPaths, errorsByPath, loadedPathsRef, loadDirectory, toggleDirectory } = useWorkspaceTree({ folders, activePath, collapseOtherFolders, refreshRequest });
  /** The sidebar terminal whose name is being edited; its row is drawn without a button around the field. */
  const [renamingTerminalId, setRenamingTerminalId] = useState<string | null>(null);
  const [contextTarget, setContextTarget] = useState<FolderContextMenuTarget | null>(null);
  const contextFocusRef = useRef<Element | null>(null);
  const [entryDraft, setEntryDraft] = useState<{ kind: "file" | "folder"; root: string; path: string; isWorkspaceRoot: boolean; x: number; y: number } | null>(null);
  const [terminalGroupsCollapsed, setTerminalGroupsCollapsed] = useState(false);
  const [agentUsageOpen, setAgentUsageOpen] = useState(false);
  const [agentUsageHeight, setAgentUsageHeight] = useState(260);
  const agentUsageDrag = useRef<{ y: number; height: number } | null>(null);
  const [terminalMenu, setTerminalMenu] = useState<PointerMenuTarget | null>(null);
  const terminalGroupDrag = useTerminalGroupDrag(onMoveTerminal);
  const closeTerminalMenu = useCallback(() => setTerminalMenu(null), []);
  const [editingTerminalGroupId, setEditingTerminalGroupId] = useState<string | null>(null);
  const [terminalGroupNameDraft, setTerminalGroupNameDraft] = useState("");
  const [restoreTerminalGroupFocusId, setRestoreTerminalGroupFocusId] = useState<string | null>(null);
  const terminalGroupNameInputRef = useRef<HTMLInputElement>(null);
  const terminalGroupFocusRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (!editingTerminalGroupId) return;
    terminalGroupNameInputRef.current?.focus();
    terminalGroupNameInputRef.current?.select();
  }, [editingTerminalGroupId]);

  useEffect(() => {
    if (editingTerminalGroupId || !restoreTerminalGroupFocusId) return;
    terminalGroupFocusRefs.current.get(restoreTerminalGroupFocusId)?.focus();
    setRestoreTerminalGroupFocusId(null);
  }, [editingTerminalGroupId, restoreTerminalGroupFocusId]);

  const beginRenameTerminalGroup = (group: TerminalGroup) => {
    setEditingTerminalGroupId(group.id);
    setTerminalGroupNameDraft(group.name);
  };

  const saveTerminalGroupName = (group: TerminalGroup) => {
    const name = terminalGroupNameDraft.trim();
    if (name) onRenameTerminalGroup(activeWorkspaceId, group.id, name);
    setRestoreTerminalGroupFocusId(group.id);
    setEditingTerminalGroupId(null);
  };

  const cancelTerminalGroupRename = (groupId: string) => {
    setRestoreTerminalGroupFocusId(groupId);
    setEditingTerminalGroupId(null);
  };

  // Closes the inline name field and returns focus to the element that had it before the context menu opened.
  const closeEntryDraft = useCallback(() => {
    setEntryDraft(null);
    const previous = contextFocusRef.current;
    contextFocusRef.current = null;
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    else document.querySelector<HTMLElement>(".workspace-explorer-tree")?.focus();
  }, []);

  const openFolderContextMenu = useCallback((root: string, path: string, isWorkspaceRoot: boolean, event: React.MouseEvent) => {
    event.preventDefault();
    contextFocusRef.current = document.activeElement;
    setContextTarget({ root, path, isWorkspaceRoot, x: event.clientX, y: event.clientY });
  }, []);

  const renderEntries = (entries: WorkspaceEntry[], root: string, depth: number, parentPath: string | null): ReactElement[] => entries.map((entry) => {
    const expanded = Boolean(expandedPaths[entry.path]);
    const children = entriesByPath[entry.path] ?? [];
    return <WorkspaceTreeNode
      key={entry.path}
      entry={entry}

      depth={depth}
      expanded={expanded}
      children={children}
      loading={Boolean(loadingPaths[entry.path])}
      error={errorsByPath[entry.path] ?? null}
      onToggle={() => toggleDirectory(root, entry.path, parentPath)}
      onRetry={() => void loadDirectory(root, entry.path, { force: true, parentPath: parentPath ?? undefined })}
      onOpen={() => onOpenFile(root, entry)}
      onContextMenu={entry.isDir ? (event) => openFolderContextMenu(root, entry.path, false, event) : undefined}
      renderChildren={(childEntries, childDepth) => renderEntries(childEntries, root, childDepth, entry.path)}
    />;
  });

  return <div className="tool-view workspace-view">
    <div className="workspace-row">
      <div className="ws-select">
        <select className="workspace-name-select" aria-label="Active terminal workspace" value={activeWorkspaceId} onChange={(event) => onActivateWorkspace(event.currentTarget.value)}>
          {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
        </select>
        <svg className="ws-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
      </div>
      <button className="ws-box" type="button" aria-label="New workspace" title="New workspace" onClick={onCreateWorkspace}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      <ActionMenu
        label="Workspace actions"
        title="Workspace actions"
        className="ws-box"
        items={[
          { label: "Rename workspace", onSelect: onRenameWorkspace, disabled: !activeWorkspaceId },
          { label: "Delete workspace", onSelect: onDeleteWorkspace, disabled: workspaces.length <= 1, title: workspaces.length <= 1 ? "Keep at least one workspace" : undefined },
        ]}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>
      </ActionMenu>
    </div>
    {toolSwitch}
    {mode === "files" && <section className="workspace-explorer" aria-label="Explorer">
      <header className="workspace-section-header">
        <h2>Explorer</h2>
        <div className="sec-acts">
          <button className="ib workspace-editor-group-create" type="button" aria-label="New group" title="New editor group" onClick={onCreateEditorGroup}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button className="ib workspace-add-folders" type="button" aria-label="Add folders" title="Add folders" onClick={onAdd}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" /><path d="M12 11v5M9.5 13.5h5" /></svg>
          </button>
          <button className="ib workspace-go-to-file" type="button" aria-label="Go to file" title="Go to file (Ctrl+P)" onClick={onGoToFile}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          </button>
        </div>
      </header>
        <div className="workspace-explorer-tree" role="tree" aria-label="Workspace files">
          <div className="workspace-explorer-tree-content">
          {folders.length === 0 ? <div className="workspace-empty"><div className="empty-icon">▣</div><h2>No folders in this workspace</h2><p>Add folders here to browse their files. Each workspace keeps its own folders.</p><button className="primary-button" onClick={onAdd} type="button">Add Folder</button></div> : folders.map((folder) => {
            const name = folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
            const selected = folder === activePath;
            const expanded = Boolean(expandedPaths[folder]);
            const entries = entriesByPath[folder] ?? [];
            return <section className={`workspace-root ${selected ? "selected" : ""}`} key={folder}>
              <div className="workspace-root-row" role="treeitem" aria-level={1} aria-expanded={expanded} onContextMenu={(event) => openFolderContextMenu(folder, folder, true, event)}>
                <button className="workspace-tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${name}`} aria-expanded={expanded} onClick={() => toggleDirectory(folder, folder, null)} type="button"><ChevronGlyph open={expanded} /></button>
                <button className="workspace-folder-select" onClick={() => { onActivate(folder); if (selected) toggleDirectory(folder, folder, null); }} type="button" aria-pressed={selected} title={folder}>
                  <span className="workspace-folder-icon" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M1.75 4.5a1 1 0 0 1 1-1h3.1l1.4 1.5h5.9a1 1 0 0 1 1 1v6.4H1.75z" /></svg></span>
                  <span className="workspace-folder-label"><strong>{name}</strong><FolderPath path={folder} /></span>
                </button>
                <button className="workspace-folder-remove" aria-label={`Remove ${name} from this workspace`} title="Remove folder" onClick={() => onRemove(folder)} type="button">×</button>
              </div>
              {expanded && <div className="workspace-tree-children" role="group">
                {loadingPaths[folder] && <div className="workspace-tree-message">Loading folder…</div>}
                {errorsByPath[folder] && <div className="workspace-tree-error"><span>{errorsByPath[folder]}</span><button onClick={() => void loadDirectory(folder, folder, { force: true })} type="button">Retry</button></div>}
                {!loadingPaths[folder] && !errorsByPath[folder] && entries.length === 0 && loadedPathsRef.current.has(folder) && <div className="workspace-tree-message">This folder is empty.</div>}
                {renderEntries(entries, folder, 1, folder)}
              </div>}
            </section>;
          })}
          </div>
        </div>
    </section>}
    {mode === "terminal" && <section className="workspace-terminal-groups" aria-label="Terminal groups">
          <header className="workspace-section-header workspace-terminal-groups-header">
            <h2>Terminal groups</h2>
            <div className="sec-acts">
              <button className={`ib workspace-terminal-resource-button${terminalUsageOpen ? " active" : ""}`} type="button" aria-label="Resource usage" aria-pressed={terminalUsageOpen} aria-controls="terminal-resource-panel" onClick={onToggleTerminalUsage} title="Toggle CPU and RAM monitor">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>
              </button>
              <GroupHeaderAddButton onClick={onAddTerminal} />
              <button className="ib workspace-terminal-group-create" type="button" aria-label="New terminal group" title="New terminal group" onClick={onCreateTerminalGroup}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
              </button>
              <button className="ib workspace-terminal-groups-toggle" type="button" aria-label={(terminalGroupsCollapsed ? "Expand" : "Collapse") + " terminal groups"} aria-expanded={!terminalGroupsCollapsed} aria-controls="workspace-terminal-groups-list" title={terminalGroupsCollapsed ? "Expand terminal groups" : "Collapse terminal groups"} onClick={() => setTerminalGroupsCollapsed((collapsed) => !collapsed)}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={terminalGroupsCollapsed ? "M9 6l6 6-6 6" : "M6 9l6 6 6-6"} /></svg>
              </button>
            </div>
          </header>
          {!terminalGroupsCollapsed && <>
            <div id="workspace-terminal-groups-list" className="workspace-terminal-groups-list">
              <PointerMenu target={terminalMenu} onClose={closeTerminalMenu} />
              {terminalGroups.map((group) => {
                const groupTerminals = group.terminalIds.map((id) => terminals.find((terminal) => terminal.id === id)).filter((terminal): terminal is TerminalSession => Boolean(terminal));
                const selected = group.id === activeTerminalGroupId;
                const groupMenuItems: ActionMenuItem[] = [
                  { label: "Rename group", onSelect: () => beginRenameTerminalGroup(group) },
                ];
                if (terminalGroups.length > 1) groupMenuItems.push({ label: "Close group", onSelect: () => onCloseTerminalGroup(group.id) });
                return <div className={"workspace-terminal-group" + (selected ? " selected" : "") + (terminalGroupDrag.dropTargetGroupId === group.id ? " drop-target" : "")} key={group.id} data-terminal-group-id={group.id}>
                  <div className="workspace-terminal-group-header">
                    {editingTerminalGroupId === group.id ? <form className="workspace-terminal-group-editor" aria-label={`Rename terminal group ${group.name}`} onSubmit={(event) => { event.preventDefault(); saveTerminalGroupName(group); }} onClick={(event) => event.stopPropagation()}>
                      <input ref={terminalGroupNameInputRef} aria-label={`New name for terminal group ${group.name}`} autoComplete="off" maxLength={60} value={terminalGroupNameDraft} onChange={(event) => setTerminalGroupNameDraft(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelTerminalGroupRename(group.id); } }} />
                      <button className="workspace-terminal-group-save" type="submit" aria-label={`Save name for terminal group ${group.name}`} title="Save name">✓</button>
                      <button className="workspace-terminal-group-cancel" type="button" aria-label={`Cancel renaming terminal group ${group.name}`} title="Cancel" onClick={() => cancelTerminalGroupRename(group.id)}>×</button>
                    </form> : <>
                      <button ref={(button) => { if (button) terminalGroupFocusRefs.current.set(group.id, button); else terminalGroupFocusRefs.current.delete(group.id); }} className="workspace-terminal-group-select" type="button" aria-label={"Select terminal group " + group.name} aria-pressed={selected} onClick={() => onSelectTerminalGroup(group.id)} onDoubleClick={() => beginRenameTerminalGroup(group)}>
                        <svg className="workspace-terminal-group-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
                        <span className="workspace-terminal-group-name">{group.name}</span>
                        <span className="workspace-terminal-group-count">{groupTerminals.length}</span>
                      </button>
                      <div className="workspace-terminal-group-acts">
                        <GroupRowAddButton groupName={group.name} onClick={() => onAddTerminalToGroup(group.id)} />
                        <ActionMenu label={`Group actions for ${group.name}`} title="Group actions" className="ib" items={groupMenuItems}>
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>
                        </ActionMenu>
                        {terminalGroups.length > 1 && <button className="ib workspace-terminal-group-delete" type="button" aria-label={`Delete terminal group ${group.name}`} title="Delete group and close its terminals" onClick={() => onDeleteTerminalGroup(group.id)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14M10 11v6M14 11v6M7 7l1 12h8l1-12M9 7V4h6v3" /></svg>
                        </button>}
                      </div>
                    </>}
                  </div>
                  {groupTerminals.map((terminal) => {
                    const renaming = renamingTerminalId === terminal.id;
                    const className = "workspace-terminal-select" + (terminal.id === activeTerminalId ? " selected" : "") + (terminalGroupDrag.dragTerminalId === terminal.id ? " dragging" : "");
                    const openMenu = (event: { preventDefault: () => void; clientX: number; clientY: number }) => {
                      event.preventDefault();
                      setTerminalMenu({ x: event.clientX, y: event.clientY, label: `${terminal.name} actions`, items: terminalMenuItems(terminalGroups.filter((other) => other.id !== group.id), { onRename: () => onRenameTerminal(group.id, terminal), onMove: (groupId) => onMoveTerminal(terminal.id, groupId), onClose: () => onCloseTerminal(terminal.id) }) });
                    };
                    const contents = <>
                      <span className="workspace-terminal-indicator" aria-hidden="true" />
                      {renaming
                        ? <TerminalSidebarNameEditor name={terminal.name} onRename={(name) => onRenameTerminalName(terminal.id, name)} onDone={() => setRenamingTerminalId(null)} />
                        : <TerminalSidebarName name={terminal.name} onEdit={() => setRenamingTerminalId(terminal.id)} />}
                    </>;
                    // While a name is being edited the row is a plain div: a button must not contain the input.
                    if (renaming) return <div className={className} key={terminal.id} onClick={() => onSelectTerminal(group.id, terminal.id)} onContextMenu={openMenu}>{contents}</div>;
                    return <button className={className} type="button" key={terminal.id} aria-label={"Select terminal " + terminal.name} aria-pressed={terminal.id === activeTerminalId} title={terminal.name} {...terminalGroupDrag.rowProps(terminal.id, group.id)} onClick={() => { if (terminalGroupDrag.consumeSuppressedClick()) return; onSelectTerminal(group.id, terminal.id); }} onContextMenu={openMenu}>{contents}</button>;
                  })}
                  {groupTerminals.length === 0 && <div className="workspace-terminal-empty">No terminals</div>}
                </div>;
              })}
              {terminalGroups.length === 0 && <div className="workspace-terminal-empty">No terminal groups</div>}
            </div>
          </>}
    </section>}
    {mode === "terminal" && <section className="sidebar-agent-usage" aria-label="Agent usage section">
      {agentUsageOpen && <div className="sidebar-agent-resize" role="separator" aria-label="Resize agent usage" aria-orientation="horizontal" aria-valuemin={100} aria-valuemax={500} aria-valuenow={agentUsageHeight} tabIndex={0}
        onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); setAgentUsageHeight((height) => Math.max(100, Math.min(500, height + (event.key === "ArrowUp" ? 20 : -20)))); } }}
        onPointerDown={(event) => { agentUsageDrag.current = { y: event.clientY, height: agentUsageHeight }; event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => { if (agentUsageDrag.current) setAgentUsageHeight(Math.max(100, Math.min(500, agentUsageDrag.current.height + agentUsageDrag.current.y - event.clientY))); }}
        onPointerUp={() => { agentUsageDrag.current = null; }} onPointerCancel={() => { agentUsageDrag.current = null; }} />}
      <button type="button" className="sidebar-agent-toggle" aria-expanded={agentUsageOpen} aria-controls="sidebar-agent-content" onClick={() => setAgentUsageOpen((open) => !open)}><span aria-hidden="true">{agentUsageOpen ? "⌄" : "›"}</span> Agent usage</button>
      {agentUsageOpen && <div id="sidebar-agent-content" className="sidebar-agent-content" style={{ height: agentUsageHeight }}><AgentUsagePanel enabled={agentUsageEnabled} /></div>}
    </section>}
    {mode === "files" && <div className="panel-footnote workspace-explorer-footnote"><span className="read-only-mark">⌂</span> Right-click folders for actions</div>}
    <div className="workspace-layout-block" role="group" aria-label={mode === "terminal" ? `Layout · ${activeTerminalGroupName}` : "Layout · Editor"}>
      {mode === "terminal"
        ? <FloatingTerminalModeToggle mode={terminalLayoutMode} onChange={onChangeTerminalLayoutMode} />
        : <div className="layout-mode-toggle editor-layout-mode-toggle floating-editor-mode-toggle" role="group" aria-label="Editor group layout mode">
          <button className={editorLayoutMode === "tiled" ? "selected" : ""} type="button" aria-pressed={editorLayoutMode === "tiled"} onClick={() => onChangeEditorLayoutMode("tiled")} title="Use the default split editor layout">Split</button>
          <button className={editorLayoutMode === "free" ? "selected" : ""} type="button" aria-pressed={editorLayoutMode === "free"} onClick={() => onChangeEditorLayoutMode("free")} title="Move editor groups freely around the canvas">Free</button>
        </div>}
    </div>
    <FolderContextMenu
      target={contextTarget}
      onClose={() => setContextTarget(null)}
      onAction={(action) => {
        if (!contextTarget) return;
        if (action === "new-file" || action === "new-folder") {
          setEntryDraft({ kind: action === "new-file" ? "file" : "folder", root: contextTarget.root, path: contextTarget.path, isWorkspaceRoot: contextTarget.isWorkspaceRoot, x: contextTarget.x, y: contextTarget.y });
          return;
        }
        onFolderContextAction(action, { root: contextTarget.root, path: contextTarget.path, isWorkspaceRoot: contextTarget.isWorkspaceRoot });
      }}
    />
    {entryDraft && <NewEntryInput
      kind={entryDraft.kind}
      parentLabel={entryDraft.path}
      x={entryDraft.x}
      y={entryDraft.y}
      existingNames={(entriesByPath[entryDraft.path] ?? []).map((entry) => entry.name)}
      onCancel={closeEntryDraft}
      onSubmit={(name) => {
        onFolderContextAction(entryDraft.kind === "file" ? "new-file" : "new-folder", { root: entryDraft.root, path: entryDraft.path, isWorkspaceRoot: entryDraft.isWorkspaceRoot, name });
        closeEntryDraft();
      }}
    />}
  </div>;
}
