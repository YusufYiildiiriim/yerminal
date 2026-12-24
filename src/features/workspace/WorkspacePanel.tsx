import { useCallback, useRef, useState, type ReactElement } from "react";
import { FolderContextMenu, type FolderContextMenuAction, type FolderContextMenuTarget } from "../explorer/FolderContextMenu";
import { WorkspaceTreeMessage, WorkspaceTreeNode } from "../explorer/WorkspaceTreeNode";
import { VirtualTreeList } from "../explorer/VirtualTreeList";
import { useWorkspaceTree } from "../explorer/useWorkspaceTree";
import type { TreeRevealRequest } from "../explorer/useTreeReveal";
import { flattenExplorerRows, type ExplorerRow, type WorkspaceEntry } from "../explorer/workspaceTree";
import { TerminalsSidebar } from "../terminal/TerminalsSidebar";
import type { TerminalGroup } from "../terminal/terminalWorkspaceActions";
import type { TerminalSession, TerminalWorkspace } from "../terminal/terminalTypes";
import { FloatingTerminalModeToggle } from "../terminal/FloatingTerminalLayoutControls";
import type { TerminalLayoutMode } from "../terminal/floatingTerminalLayout";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import type { EditorLayoutMode } from "../editor/floatingEditorLayout";
import { FolderPath } from "./FolderPath";
import { NewEntryInput } from "./NewEntryInput";

export function WorkspacePanel({ version, onOpenVersion, toolSwitch, mode, terminalLayoutMode, onChangeTerminalLayoutMode, activeTerminalGroupName, editorLayoutMode, onChangeEditorLayoutMode, onGoToFile, onCreateEditorGroup, workspaces, activeWorkspaceId, onActivateWorkspace, onCreateWorkspace, onOpenWorkspace, onOpenFolder, onRenameWorkspace, onDeleteWorkspace, folders, activePath, onAdd, onActivate, onRemove, onOpenFile, onFolderContextAction, refreshRequest, revealRequest, onRevealHandled, collapseOtherFolders, terminalGroups, activeTerminalGroupId, activeTerminalId, terminals, onCreateTerminalGroup, onCloseTerminalGroup, onDeleteTerminalGroup, onRenameTerminalGroup, onSelectTerminalGroup, onSelectTerminal, onAddTerminal, onAddTerminalToGroup, onRenameTerminal, onRenameTerminalName, onMoveTerminal, onCloseTerminal }: { version: string; onOpenVersion: () => void; toolSwitch: ReactElement; mode: "terminal" | "files"; terminalLayoutMode: TerminalLayoutMode; onChangeTerminalLayoutMode: (mode: TerminalLayoutMode) => void; activeTerminalGroupName: string; editorLayoutMode: EditorLayoutMode; onChangeEditorLayoutMode: (mode: EditorLayoutMode) => void; onGoToFile: () => void; onCreateEditorGroup: () => void; workspaces: TerminalWorkspace[]; activeWorkspaceId: string; onActivateWorkspace: (id: string) => void; onCreateWorkspace: () => void; onOpenWorkspace: () => void; onOpenFolder: () => void; onRenameWorkspace: () => void; onDeleteWorkspace: () => void; folders: string[]; activePath: string; onAdd: () => void; onActivate: (path: string) => void; onRemove: (path: string) => void; onOpenFile: (root: string, entry: WorkspaceEntry) => void; onFolderContextAction: (action: FolderContextMenuAction, target: { root: string; path: string; isWorkspaceRoot: boolean; name?: string }) => void; refreshRequest: { root: string; path: string; nonce: number } | null; revealRequest?: TreeRevealRequest | null; onRevealHandled?: () => void; collapseOtherFolders: boolean; terminalGroups: TerminalGroup[]; activeTerminalGroupId: string; activeTerminalId: string; terminals: TerminalSession[]; onCreateTerminalGroup: () => void; onCloseTerminalGroup: (groupId: string) => void; onDeleteTerminalGroup: (groupId: string) => void; onRenameTerminalGroup: (workspaceId: string, groupId: string, name: string) => void; onSelectTerminalGroup: (groupId: string) => void; onSelectTerminal: (groupId: string, terminalId: string) => void; onAddTerminal: () => void; onAddTerminalToGroup?: (groupId: string) => void;  onRenameTerminal: (groupId: string, terminal: TerminalSession) => void; onRenameTerminalName: (terminalId: string, name: string) => void; onMoveTerminal: (terminalId: string, groupId: string) => void; onCloseTerminal: (terminalId: string) => void }) {
  const { expandedPaths, entriesByPath, loadingPaths, errorsByPath, loadedPathsRef, loadDirectory, toggleDirectory, reveal } = useWorkspaceTree({ folders, activePath, collapseOtherFolders, refreshRequest, revealRequest, onRevealHandled });
  const [contextTarget, setContextTarget] = useState<FolderContextMenuTarget | null>(null);
  const contextFocusRef = useRef<Element | null>(null);
  const [entryDraft, setEntryDraft] = useState<{ kind: "file" | "folder"; root: string; path: string; isWorkspaceRoot: boolean; x: number; y: number } | null>(null);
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

  const renderExplorerRow = (root: string, row: ExplorerRow) => {
    if (row.kind === "message") return <WorkspaceTreeMessage key={row.key} rowKey={row.key} tone={row.tone} depth={row.depth} error={row.error} onRetry={() => void loadDirectory(root, row.path, { force: true, parentPath: row.parentPath ?? undefined })} />;
    const { entry } = row;
    return <WorkspaceTreeNode
      key={row.key}
      entry={entry}
      depth={row.depth}
      expanded={Boolean(expandedPaths[entry.path])}
      selected={entry.path === reveal.selectedPath}
      onToggle={() => { reveal.keepSelectionOnlyFor(entry.path); toggleDirectory(root, entry.path, row.parentPath); }}
      onOpen={() => { reveal.keepSelectionOnlyFor(entry.path); onOpenFile(root, entry); }}
      onContextMenu={entry.isDir ? (event) => openFolderContextMenu(root, entry.path, false, event) : undefined}
    />;
  };

  return <div className="tool-view workspace-view">
    <div className="workspace-top">
    {toolSwitch}
    {mode === "files" && <button className="workspace-search" type="button" aria-label="Go to file" title="Go to file (Ctrl+P)" onClick={onGoToFile}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
      <span className="workspace-search-label">Go to file</span>
      <kbd>Ctrl+P</kbd>
    </button>}
    </div>
    {mode === "terminal" && <TerminalsSidebar workspaces={workspaces} activeWorkspaceId={activeWorkspaceId} folders={folders} activePath={activePath} onActivateWorkspace={onActivateWorkspace} onCreateWorkspace={onCreateWorkspace} onOpenFolder={onOpenFolder} onOpenWorkspace={onOpenWorkspace} onRenameWorkspace={onRenameWorkspace} onDeleteWorkspace={onDeleteWorkspace} onAddFolder={onAdd} onActivateFolder={onActivate} onRemoveFolder={onRemove} onOpenTerminalHere={(path) => onFolderContextAction("open-terminal", { root: path, path, isWorkspaceRoot: true })} terminalGroups={terminalGroups} activeTerminalGroupId={activeTerminalGroupId} activeTerminalId={activeTerminalId} terminals={terminals} onCreateTerminalGroup={onCreateTerminalGroup} onCloseTerminalGroup={onCloseTerminalGroup} onDeleteTerminalGroup={onDeleteTerminalGroup} onRenameTerminalGroup={onRenameTerminalGroup} onSelectTerminalGroup={onSelectTerminalGroup} onSelectTerminal={onSelectTerminal} onAddTerminal={onAddTerminal} onAddTerminalToGroup={onAddTerminalToGroup} onRenameTerminal={onRenameTerminal} onRenameTerminalName={onRenameTerminalName} onMoveTerminal={onMoveTerminal} onCloseTerminal={onCloseTerminal} />}
    {mode === "files" && <section className="workspace-explorer" aria-label="Explorer">
        <div className="workspace-explorer-tree" role="tree" aria-label="Workspace files">
          <div className="workspace-explorer-tree-content">
          {folders.length === 0 ? <div className="workspace-empty"><div className="empty-icon">▣</div><h2>No folders in this workspace</h2><p>Add folders here to browse their files. Each workspace keeps its own folders.</p><button className="primary-button" onClick={onAdd} type="button">Add Folder</button></div> : folders.map((folder) => {
            const name = folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
            const selected = folder === activePath;
            const expanded = Boolean(expandedPaths[folder]);
            return <section className={`workspace-root ${selected ? "selected" : ""}`} key={folder}>
              <div className="workspace-root-row" role="treeitem" aria-level={1} aria-expanded={expanded} onContextMenu={(event) => openFolderContextMenu(folder, folder, true, event)}>
                <button className="workspace-tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${name}`} aria-expanded={expanded} onClick={() => toggleDirectory(folder, folder, null)} type="button"><ChevronGlyph open={expanded} /></button>
                <button className="workspace-folder-select" onClick={() => { onActivate(folder); if (selected) toggleDirectory(folder, folder, null); }} type="button" aria-pressed={selected} title={folder}>
                  <span className="workspace-folder-icon" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M1.75 4.5a1 1 0 0 1 1-1h3.1l1.4 1.5h5.9a1 1 0 0 1 1 1v6.4H1.75z" /></svg></span>
                  <span className="workspace-folder-label"><strong>{name}</strong><FolderPath path={folder} /></span>
                </button>
                <button className="workspace-folder-remove" aria-label={`Remove ${name} from this workspace`} title="Remove folder" onClick={() => onRemove(folder)} type="button">×</button>
              </div>
              {expanded && <VirtualTreeList
                rows={flattenExplorerRows(folder, { expandedPaths, entriesByPath, loadingPaths, errorsByPath, isLoaded: (path) => loadedPathsRef.current.has(path) })}
                renderRow={(row) => renderExplorerRow(folder, row)}
                scrollKey={reveal.scrollKey}
                onScrolled={reveal.clearScroll}
              />}
            </section>;
          })}
          </div>
        </div>
    </section>}
    <div className="workspace-layout-block" role="group" aria-label={mode === "terminal" ? `Layout · ${activeTerminalGroupName}` : "Layout · Editor"}>
      {mode === "terminal"
        ? <FloatingTerminalModeToggle mode={terminalLayoutMode} onChange={onChangeTerminalLayoutMode} />
        : <div className="layout-mode-toggle editor-layout-mode-toggle floating-editor-mode-toggle" role="group" aria-label="Editor group layout mode">
          <button className={editorLayoutMode === "tiled" ? "selected" : ""} type="button" aria-pressed={editorLayoutMode === "tiled"} onClick={() => onChangeEditorLayoutMode("tiled")} title="Use the default split editor layout">Split</button>
          <button className={editorLayoutMode === "free" ? "selected" : ""} type="button" aria-pressed={editorLayoutMode === "free"} onClick={() => onChangeEditorLayoutMode("free")} title="Move editor groups freely around the canvas">Free</button>
        </div>}
      {mode === "files" && <button className="workspace-new-group" type="button" aria-label="New group" title="New editor group" onClick={onCreateEditorGroup}>
        New group
      </button>}
      <button className="tool-sidebar-version" type="button" aria-label={`Version v${version}`} title="Version notes" aria-haspopup="dialog" onClick={onOpenVersion}>v{version}</button>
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
