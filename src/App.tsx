import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { GitGraphBranches } from "./features/git/GitGraphBranches";
import type { DiffVersions } from "./features/git/diffEditorModel";
import { BranchPicker } from "./features/git/BranchPicker";
import { SyncBar } from "./features/git/SyncBar";
import { GitCard } from "./features/git/GitCard";
import { LoadingState } from "./components/LoadingState";
import { OutgoingCommits } from "./features/git/OutgoingCommits";
import { HistorySection } from "./features/git/HistorySection";
import { readCollapsedRepos, repoExpansionKey, setRepoExpanded, writeCollapsedRepos } from "./features/git/repoExpansion";
import { classifyToast, type ToastKind } from "./toastKind";
import { baseName, buildChangeTree, type ChangeTreeNode } from "./features/git/changeTree";
import { MergeConflicts } from "./features/git/MergeConflicts";
import { joinRepoPath } from "./features/git/gitPaths";
import { useGitStatusRefresh } from "./features/git/useGitStatusRefresh";
import type { StatusFailKind } from "./features/git/statusRefreshScheduler";
import type { CommitFileChange, CommitInfo } from "./features/git/gitTypes";
import { TerminalResourceGraph } from "./features/terminal/TerminalResourceGraph";
import { AgentUsagePanel } from "./features/agent-usage/AgentUsagePanel";
import { AppPanelDock } from "./features/app-panel/AppPanelDock";
import { CloseAppsDialog } from "./features/app-panel/CloseAppsDialog";
import { choiceOutcome, hostedAppCount, planWindowClose, type CloseChoice } from "./features/app-panel/closeApps";
import "./features/app-panel/app-panel.css";
import { readDockPrefs, writeDockPrefs } from "./features/app-panel/dockPrefs";
import { PaneRenameInput, TerminalPaneMenu } from "./features/terminal/TerminalPaneMenu";
import { CodeWorkspace, type EditorFileTab, type EditorGroupState } from "./features/editor/CodeWorkspace";
import { QuickOpenDialog, type QuickOpenFile } from "./features/editor/QuickOpenDialog";
import type { EditorLayoutMode } from "./features/editor/floatingEditorLayout";
import { ActionMenu, type ActionMenuItem } from "./features/workspace/ActionMenu";
import { FolderPath } from "./features/workspace/FolderPath";
import { PointerMenu, type PointerMenuItem, type PointerMenuTarget } from "./features/workspace/PointerMenu";
import { FloatingTerminalDockGuides, FloatingTerminalModeToggle } from "./features/terminal/FloatingTerminalLayoutControls";
import { useFloatingTerminalLayout, type TerminalDockEdge, type TerminalLayoutMode } from "./features/terminal/floatingTerminalLayout";
import { ImperativePanelHandle, Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { clampFontSize, SettingsDialog, type AppSettings, type SectionId } from "./features/settings/SettingsDialog";
import { DEFAULT_TERMINAL_SCROLLBACK, normalizeTerminalScrollback } from "./features/terminal/terminalScrollback";
import { DEFAULT_TERMINAL_GPU_RENDERING, normalizeTerminalGpuRendering } from "./features/terminal/terminalGpuRendering";
import { ReleaseNotesDialog } from "./features/releaseNotes/ReleaseNotesDialog";
import { CURRENT_VERSION } from "./features/releaseNotes/releaseNotes";
import { applyInterfaceSize, normalizeInterfaceSize } from "./features/settings/interfaceSize";
import { WorkspaceViewLayout } from "./features/workspace/WorkspaceViewLayout";
import { SIDEBAR_DEFAULT_PERCENT, SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, preservedSidebarPercent, sidebarLimitPercent, workspaceWidthPx } from "./features/workspace/sidebarWidth";
import { FolderContextMenu, type FolderContextMenuAction, type FolderContextMenuTarget } from "./features/explorer/FolderContextMenu";
import { useTerminalGroupDrag } from "./features/terminal/useTerminalGroupDrag";
import { appendTerminalToLayout, closeTerminalGroup as closeTerminalGroupState, createInitialTerminalGroups, createTerminalGroup, moveTerminalBetweenGroups, openFolderInNewTerminal, removeTerminalFromGroups, renameTerminalGroup as renameTerminalGroupState, selectTerminalGroup as selectTerminalGroupState, type TerminalGroup } from "./features/terminal/terminalWorkspaceActions";
import { DEFAULT_LANGUAGES, normalizeEnabledLanguages } from "./features/editor/editorLanguages";
import { WindowTitleBar } from "./shell/WindowTitleBar";
import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "./styles/typography.css";
import { TerminalOpenDialog } from "./features/terminal/TerminalOpenDialog";
import { GroupHeaderAddButton, GroupRowAddButton } from "./features/terminal/TerminalGroupAddButtons";
import { TerminalSidebarName, TerminalSidebarNameEditor } from "./features/terminal/TerminalSidebarName";
import { applyTerminalGroupChoice, type TerminalGroupChoice, folderChoices, readRecentTerminalFolders, rememberTerminalFolder, resolveTerminalOpenDefaults, terminalOpenAsk, type TerminalOpenAsk, type TerminalOpenChoice } from "./features/terminal/terminalOpenTarget";
import { nextTerminalName, planRestore, readTerminalSessions, RESTORE_STAGGER_MS, SNAPSHOT_DEBOUNCE_MS, snapshotWorkspaceSessions, writeTerminalSessions, type PersistedTerminalSession, type PersistedTerminalSessions } from "./features/terminal/terminalSessionStore";
import type { TerminalExitOptions } from "./features/terminal/TerminalPane";
import "./styles/app.css";
import "./styles/themes.css";
import "./styles/workbench-ux.css";
import "./styles/git-ux.css";
import "./styles/shell-ux.css";
import "./styles/main-ux.css";

const TerminalPane = lazy(() => import("./features/terminal/TerminalPane"));


type ToolId = "terminal" | "explorer" | "changes" | "graph";
type ShellKind = "powershell" | "bash" | "zsh";
type TerminalSession = { id: string; name: string; shell: ShellKind; shellLabel: string; profileId?: string; workingDirectory: string | null; exited: boolean };
type LayoutNode = { type: "terminal"; sessionId: string } | { type: "split"; id: string; direction: "horizontal" | "vertical"; ratio: number; children: [LayoutNode, LayoutNode] };
type RepositoryInfo = { root: string; branch: string; state: string };
type FileChange = { path: string; kind: string; staged: boolean; unstaged: boolean };
type WorkspaceEntry = { name: string; path: string; isDir: boolean; size: number | null; extension: string | null };
const WORKSPACE_FILE_PREVIEW_LIMIT = 1024 * 1024;
type EditorWorkspaceState = { tabs: EditorFileTab[]; groups: EditorGroupState[]; activeGroupId: string };
type EditorSnapshot = { shortId: string; message: string; changeKind: string; author: string; timestamp: number };
type EditorFileRequest = { id: string; root: string; path: string; name: string; size?: number; sourceCommitId?: string; sourceLabel?: string; snapshot?: EditorSnapshot; view?: "text" | "diff"; diffStaged?: boolean };
type PersistedWorkspace = { folders: string[]; activePath: string };
type TerminalWorkspace = { id: string; name: string; rootPath: string; folderPaths: string[]; terminalIds: string[]; activeTerminalId: string | null; layout: LayoutNode | null; groups: TerminalGroup[]; activeGroupId: string };
type TerminalWorkspaceState = { workspaces: TerminalWorkspace[]; activeId: string };
type PersistedTerminalGroup = { id: string; name: string };
type PersistedTerminalWorkspace = { id: string; name: string; rootPath: string; folderPaths: string[]; groups: PersistedTerminalGroup[]; activeGroupId: string };

const DEFAULT_EDITOR_GROUP_ID = "editor-group-default";

function createEmptyEditorWorkspaceState(): EditorWorkspaceState {
  return { tabs: [], groups: [{ id: DEFAULT_EDITOR_GROUP_ID, name: "Editor 1", tabIds: [], activeTabId: null }], activeGroupId: DEFAULT_EDITOR_GROUP_ID };
}

const WORKSPACE_STORAGE_KEY = "yerminal.workspace";
const TERMINAL_WORKSPACES_STORAGE_KEY = "yerminal.terminal-workspaces";
const TOOL_PANEL_AUTO_HIDE_KEY = "yerminal.tool-panel-auto-hide";
// Popups opened from the sidebar (dialogs, menus, listboxes) count as part of it while auto-hide is on.
const SIDEBAR_POPUP_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';
// Open modals whose backdrop is a plain element (the role sits on an inner node): presses on them never collapse the sidebar.
const SIDEBAR_MODAL_SELECTOR = '[aria-modal="true"], .settings-overlay, .git-confirm-backdrop, .terminal-open-backdrop';
const HELP_SHORTCUTS = [
  { keys: "Ctrl/⌘ + Shift + T", label: "New terminal" },
  { keys: "Ctrl/⌘ + Shift + W", label: "Close active terminal" },
  { keys: "Ctrl/⌘ + Shift + H", label: "Split terminal horizontally" },
  { keys: "Ctrl/⌘ + Shift + V", label: "Split terminal vertically" },
  { keys: "Ctrl/⌘ + Shift + G", label: "Open Git Changes" },
  { keys: "Ctrl/⌘ + Shift + B", label: "Open Git Graph" },
  { keys: "Ctrl/⌘ + Tab", label: "Focus next terminal" },
  { keys: "Ctrl/⌘ + Shift + Tab", label: "Focus previous terminal" },
  { keys: "Alt + Shift + Arrow", label: "Resize a Free pane/group (focus a resize edge)" },
  { keys: "Ctrl/⌘ + P", label: "Quick Open files" },
  { keys: "Ctrl/⌘ + S", label: "Save active code file" },
  { keys: "Tab", label: "Insert four spaces in the code editor" },
  { keys: "Esc", label: "Close Help or commit details; cancel terminal rename" },
] as const;

function readWorkspace(): PersistedWorkspace {
  try {
    const value = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!value) return { folders: [], activePath: "" };
    const parsed = JSON.parse(value) as Partial<PersistedWorkspace>;
    const folders = normalizeWorkspaceFolders(parsed.folders);
    return { folders, activePath: typeof parsed.activePath === "string" && folders.includes(parsed.activePath) ? parsed.activePath : folders[0] ?? "" };
  } catch {
    return { folders: [], activePath: "" };
  }
}

function mergeWorkspaceFolders(current: string[], additions: string[]): string[] {
  const isWindows = navigator.userAgent.includes("Windows");
  const key = (path: string) => {
    const normalized = path.replace(/\\/g, "/").replace(/\/$/, "");
    return isWindows ? normalized.toLocaleLowerCase() : normalized;
  };
  const known = new Set(current.map(key));
  return [...current, ...additions.filter((path) => {
    const normalized = key(path);
    if (!normalized || known.has(normalized)) return false;
    known.add(normalized);
    return true;
  })];
}

function normalizeWorkspaceFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return mergeWorkspaceFolders([], value.filter((folder): folder is string => typeof folder === "string" && folder.length > 0));
}

/** Resolves after `ms`, so restored terminals start one by one. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function syncTerminalGroups(workspace: TerminalWorkspace, groups: TerminalGroup[], activeGroupId: string): TerminalWorkspace {
  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? groups[0] ?? createInitialTerminalGroups().groups[0];
  const safeGroups = groups.length > 0 ? groups : [activeGroup];
  return {
    ...workspace,
    groups: safeGroups,
    activeGroupId: activeGroup.id,
    terminalIds: safeGroups.flatMap((group) => group.terminalIds),
    activeTerminalId: activeGroup.activeTerminalId,
    layout: activeGroup.layout,
  };
}

function restoreTerminalGroups(groupsValue: unknown, activeGroupIdValue: unknown): Pick<TerminalWorkspace, "groups" | "activeGroupId"> {
  const groups: TerminalGroup[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  if (Array.isArray(groupsValue)) {
    for (const value of groupsValue) {
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const rawName = typeof record.name === "string" ? record.name.trim() : "";
      if (!id || !rawName || seenIds.has(id)) continue;
      seenIds.add(id);
      let name = rawName;
      let suffix = 2;
      while (seenNames.has(name.toLocaleLowerCase())) name = `${rawName} (${suffix++})`;
      seenNames.add(name.toLocaleLowerCase());
      groups.push({ id, name, terminalIds: [], activeTerminalId: null, layout: null });
    }
  }
  if (groups.length === 0) return createInitialTerminalGroups();
  const activeGroupId = typeof activeGroupIdValue === "string" && groups.some((group) => group.id === activeGroupIdValue)
    ? activeGroupIdValue
    : groups[0].id;
  return { groups, activeGroupId };
}

function updateActiveTerminalGroup(workspace: TerminalWorkspace, update: (group: TerminalGroup) => TerminalGroup): TerminalWorkspace {
  const group = workspace.groups.find((item) => item.id === workspace.activeGroupId) ?? workspace.groups[0];
  if (!group) return workspace;
  return syncTerminalGroups(workspace, workspace.groups.map((item) => item.id === group.id ? update(item) : item), group.id);
}

function updateTerminalGroup(workspace: TerminalWorkspace, groupId: string, update: (group: TerminalGroup) => TerminalGroup): TerminalWorkspace {
  if (!workspace.groups.some((group) => group.id === groupId)) return workspace;
  return syncTerminalGroups(workspace, workspace.groups.map((group) => group.id === groupId ? update(group) : group), workspace.activeGroupId);
}

function readTerminalWorkspaceState(): TerminalWorkspaceState {
  const legacyWorkspace = readWorkspace();
  try {
    const value = localStorage.getItem(TERMINAL_WORKSPACES_STORAGE_KEY);
    const parsed: unknown = value ? JSON.parse(value) : null;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const workspaces: TerminalWorkspace[] = [];
      const folderStateIds = new Set<string>();
      const seenIds = new Set<string>();
      const rows: unknown[] = Array.isArray(record.workspaces) ? record.workspaces : [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const workspace = row as Record<string, unknown>;
        const id = typeof workspace.id === "string" ? workspace.id.trim() : "";
        const name = typeof workspace.name === "string" ? workspace.name.trim() : "";
        const savedRootPath = typeof workspace.rootPath === "string" ? workspace.rootPath : "";
        const hasFolderState = Array.isArray(workspace.folderPaths);
        const folderPaths = hasFolderState ? normalizeWorkspaceFolders(workspace.folderPaths) : [];
        if (!id || !name || seenIds.has(id)) continue;
        seenIds.add(id);
        if (hasFolderState) folderStateIds.add(id);
        workspaces.push({
          id,
          name,
          rootPath: hasFolderState && savedRootPath && !folderPaths.includes(savedRootPath) ? "" : savedRootPath,
          folderPaths,
          terminalIds: [],
          activeTerminalId: null,
          layout: null,
          ...restoreTerminalGroups(workspace.groups, workspace.activeGroupId),
        });
      }
      if (workspaces.length > 0) {
        const activeId = typeof record.activeId === "string" && workspaces.some((workspace) => workspace.id === record.activeId)
          ? record.activeId
          : workspaces[0].id;
        const migratedWorkspaces = workspaces.map((workspace) => {
          if (folderStateIds.has(workspace.id)) return workspace;
          if (workspace.id === activeId) {
            const folderPaths = mergeWorkspaceFolders(legacyWorkspace.folders, workspace.rootPath ? [workspace.rootPath] : []);
            const rootPath = legacyWorkspace.activePath && folderPaths.includes(legacyWorkspace.activePath)
              ? legacyWorkspace.activePath
              : workspace.rootPath && folderPaths.includes(workspace.rootPath)
                ? workspace.rootPath
                : folderPaths[0] ?? "";
            return { ...workspace, folderPaths, rootPath };
          }
          const folderPaths = workspace.rootPath ? [workspace.rootPath] : [];
          return { ...workspace, folderPaths, rootPath: folderPaths[0] ?? "" };
        });
        return { workspaces: migratedWorkspaces, activeId };
      }
    }
  } catch {
    // Invalid or unavailable local storage falls back to the legacy workspace root.
  }
  const id = crypto.randomUUID();
  const folderPaths = legacyWorkspace.folders;
  const rootPath = legacyWorkspace.activePath && folderPaths.includes(legacyWorkspace.activePath)
    ? legacyWorkspace.activePath
    : folderPaths[0] ?? "";
  return {
    workspaces: [{ id, name: "Workspace 1", rootPath, folderPaths, terminalIds: [], activeTerminalId: null, layout: null, ...createInitialTerminalGroups() }],
    activeId: id,
  };
}
function changeDirectoryCommand(shell: ShellKind, path: string): string {
  if (shell === "powershell") {
    const escapedPath = path.replace(/'/g, "''");
    return `Set-Location -LiteralPath '${escapedPath}'\r`;
  }
  const escapedPath = path.replace(/'/g, "'\\''");
  return `cd -- '${escapedPath}'\n`;
}

function joinWorkspacePath(parentPath: string, name: string): string {
  const separator = parentPath.includes("\\") ? "\\" : "/";
  return parentPath.endsWith(separator) ? `${parentPath}${name}` : `${parentPath}${separator}${name}`;
}

function editorOperationKey(workspaceId: string, tabId: string): string {
  return JSON.stringify([workspaceId, tabId]);
}

/** Drops tabs from the workspace and moves each affected group's active tab to the nearest remaining neighbour. Empty groups stay. */
function withoutEditorTabs(workspace: EditorWorkspaceState, removedIds: Set<string>): EditorWorkspaceState {
  const groups = workspace.groups.map((group) => {
    if (!group.tabIds.some((id) => removedIds.has(id))) return group;
    const tabIds = group.tabIds.filter((id) => !removedIds.has(id));
    const activeIndex = group.activeTabId ? group.tabIds.indexOf(group.activeTabId) : -1;
    const activeTabId = group.activeTabId && removedIds.has(group.activeTabId)
      ? tabIds[Math.min(group.tabIds.slice(0, activeIndex).filter((id) => !removedIds.has(id)).length, tabIds.length - 1)] ?? null
      : group.activeTabId;
    return { ...group, tabIds, activeTabId };
  });
  return { ...workspace, tabs: workspace.tabs.filter((tab) => !removedIds.has(tab.id)), groups };
}

function editorResourceKey(path: string): string {
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const key = normalize(path);
  return navigator.userAgent.includes("Windows") ? key.toLowerCase() : key;
}

function normalizeEditorNewlines(content: string | null): string {
  return (content ?? "").replace(/\r\n/g, "\n");
}

function isEditorTabUnsaved(tab: EditorFileTab): boolean {
  return tab.content !== null && normalizeEditorNewlines(tab.content) !== normalizeEditorNewlines(tab.savedContent);
}

function preserveEditorLineEndings(content: string, original: string): string {
  return original.includes("\r\n") ? content.replace(/\r?\n/g, "\r\n") : content.replace(/\r\n/g, "\n");
}

const toolIconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
const tools: { id: ToolId; label: string; icon: ReactElement }[] = [
  { id: "terminal", label: "Terminal", icon: <svg {...toolIconProps}><path d="M4 6l5 5-5 5M11 18h9" /></svg> },
  { id: "explorer", label: "Editor", icon: <svg {...toolIconProps}><path d="M9 7l-5 5 5 5M15 7l5 5-5 5" /></svg> },
  { id: "changes", label: "Git Changes", icon: <svg {...toolIconProps}><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="7" r="2" /><path d="M6 7v10M18 9a4 4 0 0 1-4 4H6" /></svg> },
  { id: "graph", label: "Git Graph", icon: <svg {...toolIconProps}><circle cx="5" cy="6" r="2" /><circle cx="5" cy="18" r="2" /><circle cx="19" cy="12" r="2" /><path d="M5 8v8M7 12h10" /></svg> },
];

type ToolGroupId = "workspace" | "git";
const TOOL_GROUPS: { id: ToolGroupId; label: string; toolIds: ToolId[] }[] = [
  { id: "workspace", label: "Editor / Terminal", toolIds: ["terminal", "explorer"] },
  { id: "git", label: "Git", toolIds: ["changes", "graph"] },
];

const SETTINGS_KEY = "yerminal.app-settings.v1";
const DEFAULT_SETTINGS: AppSettings = { theme: "obsidian", editorFontFamily: '"Cascadia Code", Consolas, monospace', editorFontSize: 13, terminalFontFamily: '"Cascadia Code", Consolas, monospace', terminalFontSize: 13, quickOpenScope: "active", collapseOtherFolders: false, autoSave: false, agentUsageEnabled: false, editorMinimap: true, enabledLanguages: DEFAULT_LANGUAGES, languageSetupComplete: false, interfaceSize: "default", terminalUseDefaults: false, terminalDefaultPath: "", terminalDefaultGroup: "", terminalRestoreOnStartup: true, terminalScrollback: DEFAULT_TERMINAL_SCROLLBACK, terminalGpuRendering: DEFAULT_TERMINAL_GPU_RENDERING };
function readAppSettings(): AppSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return {
      theme: raw.theme === "nordic" || raw.theme === "foundry" ? raw.theme : "obsidian",
      editorFontFamily: typeof raw.editorFontFamily === "string" && raw.editorFontFamily.trim() ? raw.editorFontFamily : DEFAULT_SETTINGS.editorFontFamily,
      terminalFontFamily: typeof raw.terminalFontFamily === "string" && raw.terminalFontFamily.trim() ? raw.terminalFontFamily : DEFAULT_SETTINGS.terminalFontFamily,
      editorFontSize: typeof raw.editorFontSize === "number" && Number.isFinite(raw.editorFontSize) ? clampFontSize(raw.editorFontSize) : DEFAULT_SETTINGS.editorFontSize,
      terminalFontSize: typeof raw.terminalFontSize === "number" && Number.isFinite(raw.terminalFontSize) ? clampFontSize(raw.terminalFontSize) : DEFAULT_SETTINGS.terminalFontSize,
      quickOpenScope: raw.quickOpenScope === "all" ? "all" : "active",
      collapseOtherFolders: raw.collapseOtherFolders === true,
      autoSave: raw.autoSave === true,
      agentUsageEnabled: raw.agentUsageEnabled === true,
      editorMinimap: raw.editorMinimap !== false,
      enabledLanguages: normalizeEnabledLanguages(raw.enabledLanguages),
      languageSetupComplete: raw.languageSetupComplete === true,
      interfaceSize: normalizeInterfaceSize(raw.interfaceSize),
      terminalUseDefaults: raw.terminalUseDefaults === true,
      terminalDefaultPath: typeof raw.terminalDefaultPath === "string" ? raw.terminalDefaultPath.trim().slice(0, 500) : "",
      terminalDefaultGroup: typeof raw.terminalDefaultGroup === "string" ? raw.terminalDefaultGroup.trim().slice(0, 80) : "",
      terminalRestoreOnStartup: raw.terminalRestoreOnStartup !== false,
      terminalScrollback: normalizeTerminalScrollback(raw.terminalScrollback),
      terminalGpuRendering: normalizeTerminalGpuRendering(raw.terminalGpuRendering),
    };
  } catch { return DEFAULT_SETTINGS; }
}
function App() {
  const [activeTool, setActiveTool] = useState<ToolId>("terminal");
  const [toolPanelAutoHide, setToolPanelAutoHide] = useState(() => {
    try {
      return localStorage.getItem(TOOL_PANEL_AUTO_HIDE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toolsPanelRef = useRef<ImperativePanelHandle>(null);
  // The pointerdown event that React saw inside the workspace sidebar (portals included), and whether the
  // latest pointer press or keyboard input happened inside it. Focus moves caused by a press inside stay open.
  const sidebarPressEventRef = useRef<Event | null>(null);
  const sidebarPointerRef = useRef(false);
  const [toolsPanelCollapsed, setToolsPanelCollapsed] = useState(false);
  const toolClickRef = useRef<{ toolId: ToolId; initiallyCollapsed: boolean } | null>(null);
  const lastToolByGroupRef = useRef<Record<ToolGroupId, ToolId>>({ workspace: "terminal", git: "changes" });
  // The sidebar's px limits are percents of the workspace, and the open app dock takes part of the shell. Measure the
  // workspace (shell minus dock) so the sidebar minimum stays in px when the dock opens or is resized.
  const shellBodyRef = useRef<HTMLDivElement>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => window.innerWidth);
  // Sidebar width in px as the user last left it (drag end). Workspace changes re-apply it; the library's own proportional reflow does not overwrite it.
  const sidebarPxRef = useRef<number | null>(null);
  const workspaceWidthRef = useRef(workspaceWidth);
  workspaceWidthRef.current = workspaceWidth;
  // Measured before paint, so the first frame with the dock open already uses the workspace width.
  useLayoutEffect(() => {
    const body = shellBodyRef.current;
    const workspace = body?.querySelector<HTMLElement>(":scope > .workspace");
    if (!body || !workspace || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const dock = body.querySelector<HTMLElement>(":scope > .app-panel");
      const next = workspaceWidthPx(body.getBoundingClientRect().width, dock?.getBoundingClientRect().width ?? 0);
      workspaceWidthRef.current = next;
      setWorkspaceWidth(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(workspace);
    measure();
    return () => observer.disconnect();
  }, []);
  // The sidebar's size and collapsed state come from the Panel callbacks, never from imperative reads: the Panel
  // registers after the first layout effects, so calling getSize()/isCollapsed() there throws.
  const sidebarPercentRef = useRef(SIDEBAR_DEFAULT_PERCENT);
  const sidebarCollapsedRef = useRef(false);
  // Set by the Panel's own onResize: the Panel has registered by then, so resize() is safe. Mount does not need it (the default size is already right).
  const sidebarReadyRef = useRef(false);
  // When the workspace width changes, the sidebar keeps its remembered px width (clamped), not its percent.
  useLayoutEffect(() => {
    const width = workspaceWidthRef.current;
    // First measurement: the library's default (25 %) of the real workspace is the starting px width.
    if (sidebarPxRef.current === null) sidebarPxRef.current = SIDEBAR_DEFAULT_PERCENT * width / 100;
    if (!sidebarReadyRef.current || sidebarCollapsedRef.current) return;
    toolsPanelRef.current?.resize(preservedSidebarPercent(sidebarPxRef.current, width));
  }, [workspaceWidth]);
  const [activeMainView, setActiveMainView] = useState<"code" | "terminals">("terminals");
  const [terminalLayoutMode, setTerminalLayoutMode] = useState<TerminalLayoutMode>("tiled");
  const [editorLayoutMode, setEditorLayoutMode] = useState<EditorLayoutMode>("tiled");
  const [terminalViews, setTerminalViews] = useState<Record<string, string | null>>({});
  const [terminalWorkspaceState, setTerminalWorkspaceState] = useState<TerminalWorkspaceState>(() => readTerminalWorkspaceState());
  const [editorWorkspaces, setEditorWorkspaces] = useState<Record<string, EditorWorkspaceState>>({});
  const editorOperationIdsRef = useRef(new Map<string, number>());
  const nextEditorOperationIdRef = useRef(0);
  const savingEditorFilesRef = useRef(new Set<string>());
  const pendingEditorSavesRef = useRef(new Map<string, Promise<void>>());
  const autoSaveTimersRef = useRef(new Map<string, { content: string; timer: ReturnType<typeof setTimeout> | null }>());
  const autoSaveQueuedRef = useRef(new Set<string>());

  const [terminals, setTerminals] = useState<TerminalSession[]>([]);
  // Terminals restored at startup that could not start at all are dropped (the others keep the exited state).
  const restoredTerminalIdsRef = useRef(new Set<string>());
  const showToastRef = useRef<(message: string) => void>(() => {});
  const handleTerminalExit = useCallback((id: string, options?: TerminalExitOptions) => {
    if (options?.startFailed && restoredTerminalIdsRef.current.has(id)) {
      restoredTerminalIdsRef.current.delete(id);
      setTerminals((current) => current.filter((terminal) => terminal.id !== id));
      setTerminalWorkspaceState((current) => ({
        ...current,
        workspaces: current.workspaces.map((workspace) => {
          if (!workspace.terminalIds.includes(id)) return workspace;
          const next = removeTerminalFromGroups({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, id);
          return syncTerminalGroups(workspace, next.groups, next.activeGroupId);
        }),
      }));
      showToastRef.current("A restored terminal could not start and was removed.");
      return;
    }
    setTerminals((current) => current.map((terminal) => terminal.id === id ? { ...terminal, exited: true, shellLabel: terminal.exited ? terminal.shellLabel : `${terminal.shellLabel} · exited` } : terminal));
  }, []);

  // PTYs outlive their workspace view, so observe exits at the app level.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<string>("terminal-exited", ({ payload }) => handleTerminalExit(payload)).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    }).catch((error: unknown) => console.warn("Could not listen for terminal exits:", error));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleTerminalExit]);
  const [editingTerminalId, setEditingTerminalId] = useState<string | null>(null);
  const [terminalNameDraft, setTerminalNameDraft] = useState("");
  const terminalNameInputRef = useRef<HTMLInputElement>(null);
  const terminalDirectoryTargetsRef = useRef(new Map<string, string>());
  const terminalDirectoryWritesRef = useRef(new Map<string, Promise<void>>());
  const [toast, setToast] = useState<{ message: string; kind: ToastKind } | null>(null);
  const [workspaceFolderRefresh, setWorkspaceFolderRefresh] = useState<{ root: string; path: string; nonce: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [appPanelOpen, setAppPanelOpen] = useState(() => readDockPrefs().open);
  const setAppPanel = useCallback((next: boolean) => { setAppPanelOpen(next); writeDockPrefs({ open: next }); }, []);
  // Open while the folder and group prompt is up (defaults switch off); resolved by the prompt's confirm or cancel.
  const [terminalOpenPrompt, setTerminalOpenPrompt] = useState<{ ask: TerminalOpenAsk; folder: string | null; groupId: string | null } | null>(null);
  const [closePrompt, setClosePrompt] = useState<{ text: string; answer: (choice: CloseChoice) => void } | null>(null);
  const terminalOpenResolveRef = useRef<((choice: TerminalOpenChoice | null) => void) | null>(null);
  const lastTerminalGroupRef = useRef<string | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<SectionId>("appearance");
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [terminalUsageOpen, setTerminalUsageOpen] = useState(false);

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [settings, setSettings] = useState<AppSettings>(readAppSettings);
  const initializedWorkspaceIdsRef = useRef(new Set<string>());
  const floatingModeSetterRef = useRef<((mode: TerminalLayoutMode) => void) | null>(null);
  const editorModeSetterRef = useRef<((mode: EditorLayoutMode) => void) | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTerminalWorkspace = terminalWorkspaceState.workspaces.find((workspace) => workspace.id === terminalWorkspaceState.activeId) ?? terminalWorkspaceState.workspaces[0];
  const activeViewKey = terminalViewKey(activeTerminalWorkspace?.id ?? "", activeTerminalWorkspace?.activeGroupId ?? "");
  const selectedTerminalView = terminalViews[activeViewKey] ?? null;
  const focusedTerminalView = selectedTerminalView && activeTerminalWorkspace?.terminalIds.includes(selectedTerminalView) ? selectedTerminalView : null;
  const selectTerminalView = (id: string | null) => {
    if (activeTerminalWorkspace) {
      setTerminalViews((current) => ({ ...current, [activeViewKey]: id }));
      const group = activeTerminalWorkspace.groups.find((item) => item.id === activeTerminalWorkspace.activeGroupId) ?? activeTerminalWorkspace.groups[0];
      if (!id && group && !group.layout && group.terminalIds.length > 1) {
        updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (active) => ({ ...active, layout: active.layout ?? buildTerminalLayout(active.terminalIds) })));
      }
    }
    if (id) focusTerminal(id);
  };
  const workspaceFolders = activeTerminalWorkspace?.folderPaths ?? [];
  const activeWorkspaceTerminalIds = activeTerminalWorkspace?.terminalIds ?? [];
  const activeTerminalGroup = activeTerminalWorkspace?.groups.find((group) => group.id === activeTerminalWorkspace.activeGroupId) ?? activeTerminalWorkspace?.groups[0] ?? null;
  const activeGroupTerminalIds = activeTerminalGroup?.terminalIds ?? [];
  const activeWorkspaceTerminals = terminals.filter((terminal) => activeWorkspaceTerminalIds.includes(terminal.id));
  const activeGroupTerminals = activeWorkspaceTerminals.filter((terminal) => activeGroupTerminalIds.includes(terminal.id));
  const repoPath = activeTerminalWorkspace?.rootPath ?? "";
  const activeTerminalId = activeTerminalWorkspace?.activeTerminalId ?? null;
  const layout = activeTerminalWorkspace?.layout ?? null;
  const activeEditorWorkspace = editorWorkspaces[activeTerminalWorkspace?.id ?? ""] ?? createEmptyEditorWorkspaceState();

  const activeToolGroup = TOOL_GROUPS.find((group) => group.toolIds.includes(activeTool)) ?? TOOL_GROUPS[0];
  lastToolByGroupRef.current[activeToolGroup.id] = activeTool;

  const primaryToolSwitch = <div className="tool-primary-switch" role="tablist" aria-label={activeToolGroup.label}>
    {tools.filter((tool) => activeToolGroup.toolIds.includes(tool.id)).map((tool) => <button key={tool.id} role="tab" className={`tool-primary-switch-item${activeTool === tool.id ? " selected" : ""}`} type="button" aria-selected={activeTool === tool.id} title={`${tool.label} · Double-click to toggle panel`} onClick={(event) => handleToolClick(tool.id, event.detail)}>
      <span className="tool-sidebar-icon" aria-hidden="true">{tool.icon}</span>
      <span className="tool-primary-switch-label">{tool.label}</span>
    </button>)}
  </div>;

  const handleToolClick = (toolId: ToolId, clickCount: number) => {
    setActiveTool(toolId);
    setActiveMainView(toolId === "terminal" ? "terminals" : "code");
    const firstClick = toolClickRef.current;
    if (clickCount >= 2 && firstClick?.toolId === toolId) {
      if (firstClick.initiallyCollapsed) {
        toolsPanelRef.current?.expand();
        setToolsPanelCollapsed(false);
      } else {
        toolsPanelRef.current?.collapse();
        setToolsPanelCollapsed(true);
      }
      toolClickRef.current = null;
      return;
    }
    toolClickRef.current = { toolId, initiallyCollapsed: toolsPanelCollapsed };
    if (toolsPanelCollapsed) {
      toolsPanelRef.current?.expand();
      setToolsPanelCollapsed(false);
    }
  };


  useEffect(() => {
    try {
      localStorage.setItem(TOOL_PANEL_AUTO_HIDE_KEY, String(toolPanelAutoHide));
    } catch {
      // Keep the setting available for the current session when storage is unavailable.
    }
  }, [toolPanelAutoHide]);

  useEffect(() => {
    if (toolPanelAutoHide) {
      toolsPanelRef.current?.collapse();
      setToolsPanelCollapsed(true);
    } else {
      toolsPanelRef.current?.expand();
      setToolsPanelCollapsed(false);
    }
  }, [toolPanelAutoHide]);

  // With auto-hide on, the sidebar collapses on a pointer press outside it (and outside its popups and any open
  // modal), and when the window loses focus (for example a click on the app dock). Presses inside it keep it open,
  // and so do focus moves caused by them (selecting a terminal or file). Only a later outside press or window blur
  // collapses it; typing does not. Runs in the bubble phase, after React has marked presses that started inside.
  useEffect(() => {
    if (!toolPanelAutoHide) return;
    const collapseToolsPanel = () => {
      toolsPanelRef.current?.collapse();
      setToolsPanelCollapsed(true);
    };
    const onPointerDown = (event: PointerEvent) => {
      const insideSidebar = sidebarPressEventRef.current === event;
      sidebarPressEventRef.current = null;
      sidebarPointerRef.current = insideSidebar;
      if (insideSidebar) return;
      if (event.target instanceof Element && event.target.closest(SIDEBAR_POPUP_SELECTOR)) return;
      if (document.querySelector(SIDEBAR_MODAL_SELECTOR)) return;
      collapseToolsPanel();
    };
    const onKeyDown = () => {
      sidebarPointerRef.current = false;
    };
    const onWindowBlur = () => {
      sidebarPointerRef.current = false;
      collapseToolsPanel();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [toolPanelAutoHide]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.style.setProperty("--editor-font-family", settings.editorFontFamily);
    root.style.setProperty("--editor-font-size", settings.editorFontSize + "px");
    root.style.setProperty("--terminal-font-family", settings.terminalFontFamily);
    root.style.setProperty("--terminal-font-size", settings.terminalFontSize + "px");
    applyInterfaceSize(root, settings.interfaceSize ?? "default");
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Retain settings in memory. */ }
  }, [settings]);

  const openEditorFile = useCallback(async (request: EditorFileRequest, targetWorkspaceId?: string) => {
    const workspaceId = targetWorkspaceId ?? activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    const tabId = request.id;
    const operationKey = editorOperationKey(workspaceId, tabId);
    const resourceKey = editorResourceKey(request.path);
    setActiveMainView("code");
    setActiveTool((tool) => (tool === "terminal" ? "explorer" : tool));
    const workspace = editorWorkspaces[workspaceId] ?? createEmptyEditorWorkspaceState();
    const existing = workspace.tabs.find((tab) => tab.id === tabId);
    const isDiffRequest = request.view === "diff";
    // Diff tabs reload on every open so the patch never goes stale.
    const shouldLoad = !existing || existing.status === "error" || (isDiffRequest && existing.view === "diff");
    const operationId = shouldLoad ? ++nextEditorOperationIdRef.current : null;
    if (operationId !== null) editorOperationIdsRef.current.set(operationKey, operationId);
    setEditorWorkspaces((current) => {
      const currentWorkspace = current[workspaceId] ?? workspace;
      const currentTab = currentWorkspace.tabs.find((tab) => tab.id === tabId);
      const currentGroup = currentWorkspace.groups.find((group) => group.tabIds.includes(tabId));
      const targetGroupId = currentGroup?.id ?? currentWorkspace.activeGroupId;
      const groups = currentWorkspace.groups.map((group) => {
        if (group.id !== targetGroupId) return group;
        return {
          ...group,
          tabIds: currentTab ? group.tabIds : [...group.tabIds, tabId],
          activeTabId: tabId,
        };
      });
      const tabs = currentTab
        ? currentWorkspace.tabs.map((tab) => tab.id === tabId && (tab.status === "error" || (isDiffRequest && tab.view === "diff")) ? { ...tab, status: "loading" as const, error: null } : tab)
        : [...currentWorkspace.tabs, { id: tabId, root: request.root, path: request.path, name: request.name, status: "loading" as const, content: null, savedContent: null, error: null, sourceLabel: request.sourceLabel ?? null, sourceCommitId: request.sourceCommitId ?? null, snapshot: request.snapshot ?? null, view: request.view, diffStaged: request.diffStaged ?? null, isSaving: false, saveError: null }];
      return { ...current, [workspaceId]: { ...currentWorkspace, tabs, groups, activeGroupId: targetGroupId } };
    });
    if (!shouldLoad || operationId === null) return;

    const isCurrentOperation = () => editorOperationIdsRef.current.get(operationKey) === operationId;
    const updateTab = (update: (tab: EditorFileTab) => EditorFileTab) => {
      if (!isCurrentOperation()) return;
      setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((tab) => tab.id === tabId ? update(tab) : tab) } };
      });
    };

    if (request.size !== undefined && request.size > WORKSPACE_FILE_PREVIEW_LIMIT) {
      updateTab((tab) => ({ ...tab, status: "error", error: "This file exceeds the 1 MiB preview limit." }));
      return;
    }
    if (!isTauri()) {
      updateTab((tab) => ({ ...tab, status: "error", error: "File preview is available in the desktop app." }));
      return;
    }

    if (request.view === "diff") {
      try {
        const patchRequest = request.sourceCommitId
          ? invoke<string>("git_commit_file_diff", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
          : invoke<string>("git_diff", { path: request.root, filePath: request.path, staged: request.diffStaged });
        // Full texts feed the Monaco diff; if they cannot be read the tab keeps the patch view.
        const versionsRequest = request.sourceCommitId
          ? invoke<DiffVersions>("git_commit_file_versions", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
          : invoke<DiffVersions>("git_diff_versions", { path: request.root, filePath: request.path, staged: request.diffStaged === true });
        const [diff, versions] = await Promise.all([patchRequest, versionsRequest.catch((): null => null)]);
        if (!isCurrentOperation()) return;
        if (diff.length > WORKSPACE_FILE_PREVIEW_LIMIT) {
          updateTab((tab) => ({ ...tab, status: "error", error: "This diff exceeds the 1 MiB preview limit." }));
          return;
        }
        updateTab((tab) => request.sourceCommitId
          ? ({ ...tab, status: "ready", content: diff, savedContent: diff, diffVersions: versions, sourceLabel: request.sourceLabel ?? "Commit changes", sourceCommitId: request.sourceCommitId, snapshot: request.snapshot ?? null, saveError: null })
          : ({ ...tab, status: "ready", content: diff, savedContent: diff, diffVersions: versions, sourceLabel: request.diffStaged ? "Index snapshot" : "Working tree snapshot", sourceCommitId: null, snapshot: null, saveError: null }));
      } catch (reason) {
        // The backend reports an oversized patch as a raw "too large" error; show the same state as the length check.
        const message = String(reason);
        const error = message.toLowerCase().includes("too large") ? "This diff exceeds the 1 MiB preview limit." : message;
        updateTab((tab) => ({ ...tab, status: "error", error }));
      }
      return;
    }

    try {
      const pendingSave = pendingEditorSavesRef.current.get(resourceKey);
      if (pendingSave) await pendingSave.catch(() => undefined);
      if (!isCurrentOperation()) return;
      const result = request.sourceCommitId
        ? await invoke<{ content: string; sourceLabel: string }>("git_commit_file_content", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
        : { content: await invoke<string>("read_workspace_text_file", { root: request.root, path: request.path }), sourceLabel: "Workspace file" };
      updateTab((tab) => ({ ...tab, status: "ready", content: result.content, savedContent: result.content, sourceLabel: result.sourceLabel, sourceCommitId: request.sourceCommitId ?? null, snapshot: request.snapshot ?? null, saveError: null }));
    } catch (reason) {
      const message = String(reason);
      const normalized = message.toLowerCase();
      const error = normalized.includes("binary")
        ? "Binary file preview is unavailable."
        : normalized.includes("utf-8")
          ? "This file isn't UTF-8 text and can't be previewed."
          : normalized.includes("too large")
            ? "This file exceeds the 1 MiB preview limit."
            : message;
      updateTab((tab) => ({ ...tab, status: "error", error }));
    }
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);

  const openCommitFileInEditor = useCallback((commit: CommitInfo, file: CommitFileChange, root: string = repoPath) => {
    void openEditorFile({ id: `commitdiff:${root}:${commit.id}:${file.path}`, view: "diff", root, path: file.path, name: file.path.split(/[\\/]/).pop() ?? file.path, sourceCommitId: commit.id, sourceLabel: `${commit.shortId} · ${file.kind}`, snapshot: { shortId: commit.shortId, message: commit.message, changeKind: file.kind, author: commit.author, timestamp: commit.timestamp } });
    setActiveMainView("code");
  }, [openEditorFile, repoPath]);

  const updateEditorFileContent = useCallback((tabId: string, content: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return {
        ...current,
        [workspaceId]: {
          ...workspace,
          tabs: workspace.tabs.map((tab) => tab.id === tabId && !tab.sourceCommitId && tab.view !== "diff"
            ? { ...tab, content, saveError: null }
            : tab),
        },
      };
    });
  }, [activeTerminalWorkspace?.id]);

  const saveEditorFile = useCallback(async (tabId: string, targetWorkspaceId?: string) => {
    const workspaceId = targetWorkspaceId ?? activeTerminalWorkspace?.id;
    if (!workspaceId || !isTauri()) return;
    const tab = editorWorkspaces[workspaceId]?.tabs.find((candidate) => candidate.id === tabId);
    if (!tab || tab.status !== "ready" || tab.sourceCommitId || tab.view === "diff" || tab.content === null || tab.savedContent === null) return;
    if (normalizeEditorNewlines(tab.content) === normalizeEditorNewlines(tab.savedContent)) return;

    const operationKey = editorOperationKey(workspaceId, tabId);
    const resourceKey = editorResourceKey(tab.path);
    if (savingEditorFilesRef.current.has(resourceKey)) return;
    const operationId = ++nextEditorOperationIdRef.current;
    editorOperationIdsRef.current.set(operationKey, operationId);
    savingEditorFilesRef.current.add(resourceKey);
    const contentToSave = preserveEditorLineEndings(tab.content, tab.savedContent);
    const expectedContent = tab.savedContent;
    const isCurrentOperation = () => editorOperationIdsRef.current.get(operationKey) === operationId;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, isSaving: true, saveError: null } : item) } };
    });

    let pendingSave: Promise<void> | null = null;
    try {
      pendingSave = invoke<void>("write_workspace_text_file", { root: tab.root, path: tab.path, content: contentToSave, expectedContent });
      pendingEditorSavesRef.current.set(resourceKey, pendingSave);
      await pendingSave;
      if (!isCurrentOperation()) return;
      setEditorWorkspaces((current) => {
        const workspace = current[workspaceId];
        if (!workspace) return current;
        return {
          ...current,
          [workspaceId]: {
            ...workspace,
            tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, savedContent: contentToSave, isSaving: false, saveError: null } : item),
          },
        };
      });
    } catch (reason) {
      if (!isCurrentOperation()) return;
      const message = String(reason);
      const normalized = message.toLowerCase();
      const saveError = normalized.includes("changed on disk")
        ? "The file changed on disk. Your edits remain here; copy them before closing the tab and reopening the latest version."
        : normalized.includes("outside")
          ? "This file is outside the included workspace folder and cannot be saved."
          : normalized.includes("binary") || normalized.includes("utf-8")
            ? "This file is not supported for text editing."
            : normalized.includes("too large")
              ? "This file exceeds the 1 MiB editing limit."
              : message;
      setEditorWorkspaces((current) => {
        const workspace = current[workspaceId];
        if (!workspace) return current;
        return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, isSaving: false, saveError } : item) } };
      });
    } finally {
      savingEditorFilesRef.current.delete(resourceKey);
      if (pendingSave && pendingEditorSavesRef.current.get(resourceKey) === pendingSave) {
        pendingEditorSavesRef.current.delete(resourceKey);
      }
    }
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);

  const saveEditorFileRef = useRef(saveEditorFile);
  saveEditorFileRef.current = saveEditorFile;

  useEffect(() => {
    const timers = autoSaveTimersRef.current;
    if (!settings.autoSave || !isTauri()) {
      for (const entry of timers.values()) if (entry.timer) clearTimeout(entry.timer);
      timers.clear();
      autoSaveQueuedRef.current.clear();
      return;
    }

    const dirtyFiles = new Map<string, { workspaceId: string; tabId: string; path: string; content: string; isSaving: boolean }>();
    for (const [workspaceId, workspace] of Object.entries(editorWorkspaces)) {
      for (const tab of workspace.tabs) {
        if (tab.status !== "ready" || tab.sourceCommitId || tab.view === "diff" || tab.content === null || tab.savedContent === null) continue;
        if (normalizeEditorNewlines(tab.content) === normalizeEditorNewlines(tab.savedContent)) continue;
        dirtyFiles.set(editorOperationKey(workspaceId, tab.id), { workspaceId, tabId: tab.id, path: tab.path, content: tab.content, isSaving: tab.isSaving });
      }
    }

    for (const [key, entry] of timers) {
      if (dirtyFiles.has(key)) continue;
      if (entry.timer) clearTimeout(entry.timer);
      timers.delete(key);
      autoSaveQueuedRef.current.delete(key);
    }
    for (const key of autoSaveQueuedRef.current) if (!dirtyFiles.has(key)) autoSaveQueuedRef.current.delete(key);
    for (const [key, file] of dirtyFiles) {
      const existing = timers.get(key);
      const retryQueued = autoSaveQueuedRef.current.has(key);
      if (retryQueued && file.isSaving) continue;
      if (retryQueued) autoSaveQueuedRef.current.delete(key);
      if (existing?.content === file.content && !retryQueued) continue;
      if (existing?.timer) clearTimeout(existing.timer);
      const entry = { content: file.content, timer: null as ReturnType<typeof setTimeout> | null };
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const resourceKey = editorResourceKey(file.path);
        if (savingEditorFilesRef.current.has(resourceKey)) {
          autoSaveQueuedRef.current.add(key);
          return;
        }
        void saveEditorFileRef.current(file.tabId, file.workspaceId);
      }, 1000);
      timers.set(key, entry);
    }
  }, [editorWorkspaces, settings.autoSave]);

  useEffect(() => () => {
    for (const entry of autoSaveTimersRef.current.values()) if (entry.timer) clearTimeout(entry.timer);
    autoSaveTimersRef.current.clear();
    autoSaveQueuedRef.current.clear();
  }, []);

  const hasUnsavedEditorTabs = useMemo(
    () => Object.values(editorWorkspaces).some((workspace) => workspace.tabs.some((tab) => tab.isSaving || isEditorTabUnsaved(tab))),
    [editorWorkspaces],
  );

  useEffect(() => {
    if (!hasUnsavedEditorTabs) return;
    const blockUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy browsers only show the prompt when returnValue is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", blockUnload);
    return () => window.removeEventListener("beforeunload", blockUnload);
  }, [hasUnsavedEditorTabs]);

  const editorWorkspacesRef = useRef(editorWorkspaces);
  editorWorkspacesRef.current = editorWorkspaces;
  const terminalsRef = useRef(terminals);
  terminalsRef.current = terminals;
  const pendingTerminalCloseIdsRef = useRef(new Set<string>());

  // Native close requests do not pass through beforeunload, so guard them in Tauri too.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const appWindow = getCurrentWindow();
        const stop = await appWindow.onCloseRequested(async (event) => {
          const unsavedNames = [...new Set(Object.values(editorWorkspacesRef.current)
            .flatMap((workspace) => workspace.tabs)
            .filter((tab) => tab.isSaving || isEditorTabUnsaved(tab))
            .map((tab) => tab.name))];
          const runningTerminalCount = terminalsRef.current.filter((terminal) => !terminal.exited).length;
          // One flow: terminals, unsaved files and hosted apps are asked about together.
          const plan = planWindowClose({ unsavedNames, runningTerminals: runningTerminalCount, hostedApps: await hostedAppCount() });
          if (plan.kind === "none") return;
          event.preventDefault();
          if (plan.kind === "plain") {
            if (await window.confirm(plan.text)) await appWindow.destroy();
            return;
          }
          const choice = await new Promise<CloseChoice>((resolve) => setClosePrompt({ text: plan.text, answer: resolve }));
          setClosePrompt(null);
          const outcome = choiceOutcome(choice);
          if (!outcome.quit) return;
          // Keep apps open: destroying the window releases them to the desktop (the Destroyed handler).
          if (outcome.closeHosted) await invoke("app_panel_close_all").catch(() => undefined);
          await appWindow.destroy();
        });
        if (cancelled) stop();
        else unlisten = stop;
      } catch {
        // Without the listener the window still closes; beforeunload remains the fallback.
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  const createEditorGroup = useCallback(() => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setActiveMainView("code");
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId] ?? createEmptyEditorWorkspaceState();
      let nextIndex = workspace.groups.length + 1;
      while (workspace.groups.some((group) => group.name === "Editor " + nextIndex)) nextIndex += 1;
      const group: EditorGroupState = { id: "editor-group-" + crypto.randomUUID(), name: "Editor " + nextIndex, tabIds: [], activeTabId: null };
      return { ...current, [workspaceId]: { ...workspace, groups: [...workspace.groups, group], activeGroupId: group.id } };
    });
  }, [activeTerminalWorkspace?.id]);

  const registerEditorLayoutControl = useCallback((mode: EditorLayoutMode, setMode: (mode: EditorLayoutMode) => void) => {
    editorModeSetterRef.current = setMode;
    setEditorLayoutMode((current) => current === mode ? current : mode);
  }, []);

  const changeEditorLayoutMode = useCallback((mode: EditorLayoutMode) => {
    editorModeSetterRef.current?.(mode);
  }, []);

  const activateEditorGroup = useCallback((groupId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace || workspace.activeGroupId === groupId || !workspace.groups.some((group) => group.id === groupId)) return current;
      return { ...current, [workspaceId]: { ...workspace, activeGroupId: groupId } };
    });
  }, [activeTerminalWorkspace?.id]);

  const moveEditorTab = useCallback((tabId: string, targetGroupId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace || !workspace.groups.some((group) => group.id === targetGroupId)) return current;
      const groups = workspace.groups.map((group) => {
        if (group.id === targetGroupId) {
          return { ...group, tabIds: group.tabIds.includes(tabId) ? group.tabIds : [...group.tabIds, tabId], activeTabId: tabId };
        }
        const tabIds = group.tabIds.filter((id) => id !== tabId);
        return { ...group, tabIds, activeTabId: group.activeTabId === tabId ? tabIds[tabIds.length - 1] ?? null : group.activeTabId };
      });
      return { ...current, [workspaceId]: { ...workspace, groups, activeGroupId: targetGroupId } };
    });
  }, [activeTerminalWorkspace?.id]);

  const closeEditorGroup = useCallback((groupId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace || workspace.groups.length <= 1) return current;
      const closingIndex = workspace.groups.findIndex((group) => group.id === groupId);
      if (closingIndex < 0) return current;
      const destinationIndex = closingIndex > 0 ? closingIndex - 1 : 1;
      const closingGroup = workspace.groups[closingIndex];
      const destination = workspace.groups[destinationIndex];
      const groups = workspace.groups
        .filter((group) => group.id !== groupId)
        .map((group) => group.id === destination.id
          ? { ...group, tabIds: [...group.tabIds, ...closingGroup.tabIds.filter((id) => !group.tabIds.includes(id))], activeTabId: closingGroup.activeTabId ?? group.activeTabId }
          : group);
      return { ...current, [workspaceId]: { ...workspace, groups, activeGroupId: workspace.activeGroupId === groupId ? destination.id : workspace.activeGroupId } };
    });
  }, [activeTerminalWorkspace?.id]);

  const selectEditorTab = useCallback((groupId: string, tabId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      const targetGroup = workspace.groups.find((group) => group.id === groupId && group.tabIds.includes(tabId));
      if (!targetGroup) return current;
      return {
        ...current,
        [workspaceId]: {
          ...workspace,
          activeGroupId: groupId,
          groups: workspace.groups.map((group) => group.id === groupId ? { ...group, activeTabId: tabId } : group),
        },
      };
    });
  }, [activeTerminalWorkspace?.id]);

  const closeEditorTab = useCallback(async (tabId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    const tab = editorWorkspaces[workspaceId]?.tabs.find((item) => item.id === tabId);
    const name = tab?.name ?? "this file";
    // A tab whose write is still in flight may look clean while the disk is about to change.
    const prompt = tab?.isSaving
      ? `${name} is still saving. Close it anyway? The save will finish in the background.`
      : tab && isEditorTabUnsaved(tab) ? `Discard unsaved changes to ${name}?` : null;
    if (prompt && !(await window.confirm(prompt))) return;
    editorOperationIdsRef.current.delete(editorOperationKey(workspaceId, tabId));
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: withoutEditorTabs(workspace, new Set([tabId])) };
    });
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);

  const updateTerminalWorkspace = useCallback((workspaceId: string, update: (workspace: TerminalWorkspace) => TerminalWorkspace) => {
    setTerminalWorkspaceState((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => workspace.id === workspaceId ? update(workspace) : workspace),
    }));
  }, []);

  const addTerminalGroup = useCallback(() => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = createTerminalGroup({ groups: current.groups, activeGroupId: current.activeGroupId });
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const chooseTerminalGroup = useCallback((groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || groupId === workspace.activeGroupId) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = selectTerminalGroupState({ groups: current.groups, activeGroupId: current.activeGroupId }, groupId);
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const moveTerminalToGroup = useCallback((sessionId: string, groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = moveTerminalBetweenGroups({ groups: current.groups, activeGroupId: current.activeGroupId }, sessionId, groupId);
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
    setTerminalViews((current) => ({ ...current, [terminalViewKey(workspace.id, workspace.activeGroupId)]: null }));
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const closeTerminalGroup = useCallback((groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = closeTerminalGroupState({ groups: current.groups, activeGroupId: current.activeGroupId }, groupId);
      return next === current || next.groups === current.groups ? current : syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const dockTerminalToTiledLayout = useCallback((sessionId: string, edge: TerminalDockEdge) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    updateTerminalWorkspace(workspaceId, (workspace) => {
      const group = workspace.groups.find((item) => item.id === workspace.activeGroupId);
      if (!group?.terminalIds.includes(sessionId)) return workspace;
      const remainingIds = group.terminalIds.filter((id) => id !== sessionId);
      const remainingLayout = group.layout
        ? removeTerminal(group.layout, sessionId)
        : remainingIds.length > 0 ? buildTerminalLayout(remainingIds) : null;
      const terminalNode: LayoutNode = { type: "terminal", sessionId };
      const direction = edge === "left" || edge === "right" ? "horizontal" : "vertical";
      const before = edge === "left" || edge === "top";
      const layout: LayoutNode = remainingLayout
        ? { type: "split", id: crypto.randomUUID(), direction, ratio: 0.5, children: before ? [terminalNode, remainingLayout] : [remainingLayout, terminalNode] }
        : terminalNode;
      return updateTerminalGroup(workspace, group.id, (current) => ({ ...current, layout }));
    });
  }, [activeTerminalWorkspace?.id, updateTerminalWorkspace]);

  const changeTerminalLayoutMode = useCallback((mode: TerminalLayoutMode) => {
    const workspace = activeTerminalWorkspace;
    if (mode === "floating" && workspace) {
      setTerminalViews((current) => ({ ...current, [terminalViewKey(workspace.id, workspace.activeGroupId)]: null }));
    }
    const group = workspace?.groups.find((item) => item.id === workspace.activeGroupId) ?? workspace?.groups[0];
    if (mode === "tiled" && workspace && group && !group.layout && group.terminalIds.length > 1) {
      updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (active) => ({ ...active, layout: buildTerminalLayout(active.terminalIds) })));
    }
    floatingModeSetterRef.current?.(mode);
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const registerFloatingLayoutControl = useCallback((mode: TerminalLayoutMode, setMode: (mode: TerminalLayoutMode) => void) => {
    setTerminalLayoutMode(mode);
    floatingModeSetterRef.current = setMode;
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = null;
    setToast(null);
  }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast({ message, kind: classifyToast(message) });
    toastTimeoutRef.current = setTimeout(() => {
      toastTimeoutRef.current = null;
      setToast(null);
    }, 5000);
  }, []);

  const renameTerminalGroup = useCallback((workspaceId: string, groupId: string, name: string) => {
    const workspace = terminalWorkspaceState.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    const duplicate = workspace.groups.some((group) => group.id !== groupId && group.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
    if (duplicate) {
      showToast("Choose a unique terminal group name.");
      return;
    }
    updateTerminalWorkspace(workspaceId, (current) => {
      const currentGroups = { groups: current.groups, activeGroupId: current.activeGroupId };
      const next = renameTerminalGroupState(currentGroups, groupId, name);
      return next === currentGroups ? current : syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [showToast, terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  useEffect(() => {
    try {
      localStorage.setItem(TERMINAL_WORKSPACES_STORAGE_KEY, JSON.stringify({
        workspaces: terminalWorkspaceState.workspaces.map(({ id, name, rootPath, folderPaths, groups, activeGroupId }) => ({
          id,
          name,
          rootPath,
          folderPaths,
          groups: groups.map(({ id: groupId, name: groupName }) => ({ id: groupId, name: groupName })),
          activeGroupId,
        } satisfies PersistedTerminalWorkspace)),
        activeId: terminalWorkspaceState.activeId,
      }));
    } catch (reason) {
      showToast(`Could not save terminal workspaces: ${String(reason)}`);
    }
  }, [showToast, terminalWorkspaceState]);


  // The webview's native menu (emoji, undo, ...) is a web artifact; the app draws its own menus.
  useEffect(() => {
    const block = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("contextmenu", block);
    return () => document.removeEventListener("contextmenu", block);
  }, []);

  useEffect(() => () => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
  }, []);

  useEffect(() => {
    if (editingTerminalId) {
      terminalNameInputRef.current?.focus();
      terminalNameInputRef.current?.select();
    }
  }, [editingTerminalId]);

  const createTerminal = useCallback(async (showInTabs = true, workingDirectory?: string, nameOverride?: string): Promise<TerminalSession | null> => {
    dismissToast();
    if (!isTauri()) {
      showToast("Install Rust/Cargo and launch the desktop app with npm run tauri dev.");
      return null;
    }
    try {
      const shell: ShellKind = navigator.userAgent.includes("Windows") ? "powershell" : "bash";
      const id = crypto.randomUUID();
      const terminal: TerminalSession = {
        id,
        exited: false,
        name: nameOverride ?? (activeWorkspaceTerminalIds.length === 0 ? (shell === "powershell" ? "PowerShell" : shell) : nextTerminalName(terminals.filter((item) => activeWorkspaceTerminalIds.includes(item.id)).map((item) => item.name), activeWorkspaceTerminalIds.length + 1)),
        shell,
        shellLabel: shell === "powershell" ? "PowerShell" : shell,
        workingDirectory: workingDirectory ?? (repoPath || null),
      };
      setTerminals((current) => [...current, terminal]);
      if (activeTerminalWorkspace) updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
        ...group,
        terminalIds: [...group.terminalIds, id],
        activeTerminalId: id,
        layout: showInTabs && group.terminalIds.length > 0 ? (workingDirectory ? appendTerminalToLayout(group.layout ?? buildTerminalLayout(group.terminalIds), id) : buildTerminalLayout([...group.terminalIds, id])) : group.layout,
      })));
      return terminal;
    } catch (reason) {
      showToast(String(reason));
      return null;
    }
  }, [activeTerminalWorkspace, activeWorkspaceTerminalIds.length, dismissToast, repoPath, showToast, terminals, updateTerminalWorkspace]);

  /** Folder and group for a new terminal. With defaults on nothing is asked; otherwise the prompt answers, and cancel gives null. */
  const chooseTerminalTarget = useCallback((folder: string | undefined, ask: TerminalOpenAsk, fixedGroupId?: string): Promise<TerminalOpenChoice | null> => {
    const workspace = activeTerminalWorkspace;
    const fixedFolder = folder ?? null;
    if (settings.terminalUseDefaults === true) {
      const defaults = resolveTerminalOpenDefaults(settings, workspace?.groups ?? []);
      return Promise.resolve({ folder: fixedFolder ?? defaults.folder, group: ask.group ? defaults.group : null });
    }
    if (!workspace) return Promise.resolve({ folder: fixedFolder, group: null });
    terminalOpenResolveRef.current?.(null);
    return new Promise((resolve) => {
      terminalOpenResolveRef.current = (choice) => resolve(choice === null ? null : { folder: ask.folder ? choice.folder : fixedFolder, group: choice.group, name: choice.name });
      setTerminalOpenPrompt({ ask, folder: fixedFolder, groupId: fixedGroupId ?? null });
    });
  }, [activeTerminalWorkspace, settings]);

  /** The name a terminal gets when none is typed: "PowerShell"/"bash" in an empty group, else the next free "Terminal N". */
  // Names are kept unique across the open terminals, so two groups never show the same label.
  const automaticTerminalName = (groupTerminalIds: readonly string[]): string => {
    const takenNames = terminalsRef.current.map((terminal) => terminal.name);
    const shellLabel = navigator.userAgent.includes("Windows") ? "PowerShell" : "bash";
    if (groupTerminalIds.length === 0) return takenNames.some((name) => name.toLocaleLowerCase() === shellLabel.toLocaleLowerCase()) ? nextTerminalName(takenNames, 1) : shellLabel;
    return nextTerminalName(takenNames, groupTerminalIds.length + 1);
  };

  const finishTerminalOpenPrompt = useCallback((choice: TerminalOpenChoice | null) => {
    const resolve = terminalOpenResolveRef.current;
    terminalOpenResolveRef.current = null;
    setTerminalOpenPrompt(null);
    resolve?.(choice);
  }, []);

  const browseTerminalFolder = useCallback(async (): Promise<string | null> => {
    try {
      const selection = await open({ directory: true, multiple: false, title: "Terminal Folder" });
      return typeof selection === "string" ? selection : null;
    } catch (reason) {
      showToast(String(reason));
      return null;
    }
  }, [showToast]);

  /** Every entry point that opens a terminal goes through here: defaults or prompt, then the group, then the terminal. */
  const startTerminal = useCallback(async (showInTabs = true, folder?: string, ask: TerminalOpenAsk = { folder: true, group: true }, fixedGroupId?: string): Promise<TerminalSession | null> => {
    const workspace = activeTerminalWorkspace;
    const choice = await chooseTerminalTarget(folder, ask, fixedGroupId);
    if (!choice) return null;
    // A group the entry point already knows (its row or the header) wins over the group choice.
    const groupChoice: TerminalGroupChoice | null = fixedGroupId ? { kind: "existing", id: fixedGroupId } : choice.group;
    if (workspace) lastTerminalGroupRef.current = workspace.activeGroupId;
    let targetTerminalIds = workspace?.groups.find((group) => group.id === workspace.activeGroupId)?.terminalIds ?? [];
    if (workspace && groupChoice) {
      const next = applyTerminalGroupChoice({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, groupChoice);
      lastTerminalGroupRef.current = next.activeGroupId;
      targetTerminalIds = next.groups.find((group) => group.id === next.activeGroupId)?.terminalIds ?? [];
      updateTerminalWorkspace(workspace.id, (current) => syncTerminalGroups(current, next.groups, next.activeGroupId));
    }
    // The typed name wins; otherwise the automatic name is worked out for the group the terminal actually lands in.
    const created = await createTerminal(showInTabs, choice.folder ?? undefined, choice.name ?? automaticTerminalName(targetTerminalIds));
    if (created && choice.folder) rememberTerminalFolder(choice.folder);
    return created;
  }, [activeTerminalWorkspace, chooseTerminalTarget, createTerminal, updateTerminalWorkspace]);

  // Startup restore: each saved terminal starts again in its folder, group and name. No folder or group
  // question is asked, and the automatic first terminal does not run for a workspace that has saved terminals.
  const restorePlannedRef = useRef<Set<string> | null>(null);
  const restorePendingRef = useRef(new Set<string>());
  const restoreDoneRef = useRef(false);
  useEffect(() => {
    showToastRef.current = showToast;
    if (restorePlannedRef.current !== null) return;
    const planned = new Map<string, { rootPath: string; items: PersistedTerminalSession[] }>();
    const restoreOn = isTauri() && settings.terminalRestoreOnStartup !== false;
    if (restoreOn) {
      const saved = readTerminalSessions();
      for (const workspace of terminalWorkspaceState.workspaces) {
        const list = saved.workspaces[workspace.id] ?? [];
        if (list.length === 0) continue;
        planned.set(workspace.id, { rootPath: workspace.rootPath, items: planRestore(list, workspace.groups.map((group) => group.id), workspace.activeGroupId) });
      }
    }
    restorePlannedRef.current = new Set(planned.keys());
    restorePendingRef.current = new Set(planned.keys());
    if (planned.size === 0) {
      restoreDoneRef.current = true;
      return;
    }
    const restoreOne = async (workspaceId: string, rootPath: string, item: PersistedTerminalSession): Promise<boolean> => {
      let directory: string | null = item.workingDirectory ?? (rootPath || null);
      let fellBack = false;
      if (item.workingDirectory) {
        try {
          await invoke("check_terminal_directory", { path: item.workingDirectory });
        } catch {
          directory = rootPath || null;
          fellBack = true;
        }
      }
      const shell: ShellKind = item.shell === "bash" || item.shell === "zsh" ? item.shell : "powershell";
      const id = crypto.randomUUID();
      restoredTerminalIdsRef.current.add(id);
      setTerminals((current) => [...current, { id, exited: false, name: item.name, shell, shellLabel: shell === "powershell" ? "PowerShell" : shell, workingDirectory: directory }]);
      updateTerminalWorkspace(workspaceId, (workspace) => {
        const group = workspace.groups.find((candidate) => candidate.id === item.groupId) ?? workspace.groups.find((candidate) => candidate.id === workspace.activeGroupId) ?? workspace.groups[0];
        if (!group) return workspace;
        return updateTerminalGroup(workspace, group.id, (current) => {
          const terminalIds = [...current.terminalIds, id];
          return { ...current, terminalIds, activeTerminalId: item.active || current.activeTerminalId === null ? id : current.activeTerminalId, layout: buildTerminalLayout(terminalIds) };
        });
      });
      return fellBack;
    };
    void (async () => {
      let fellBackCount = 0;
      for (const [workspaceId, { rootPath, items }] of planned) {
        for (const item of items) {
          await wait(RESTORE_STAGGER_MS);
          if (await restoreOne(workspaceId, rootPath, item)) fellBackCount += 1;
        }
        restorePendingRef.current.delete(workspaceId);
      }
      restoreDoneRef.current = true;
      if (fellBackCount > 0) {
        showToastRef.current(`${fellBackCount === 1 ? "A saved folder no longer exists" : `${fellBackCount} saved folders no longer exist`}; those terminals opened in the workspace root.`);
      }
    })();
    // restoreOne reads only the state setters and the refs above, so the effect runs once per app start.
  }, [settings.terminalRestoreOnStartup, terminalWorkspaceState.workspaces, showToast, updateTerminalWorkspace]);

  // Saves the open terminals (names, groups, order, folders, active) after each change, debounced.
  // Nothing is written before the startup restore has finished, so a half-started list cannot replace the saved one.
  useEffect(() => {
    if (!isTauri() || settings.terminalRestoreOnStartup === false) return;
    const timer = window.setTimeout(() => {
      if (!restoreDoneRef.current) return;
      const workspaces: PersistedTerminalSessions["workspaces"] = {};
      for (const workspace of terminalWorkspaceState.workspaces) {
        workspaces[workspace.id] = snapshotWorkspaceSessions(
          workspace.groups.map((group) => ({ id: group.id, terminalIds: group.terminalIds, activeTerminalId: group.activeTerminalId })),
          terminals.map((terminal) => ({ id: terminal.id, name: terminal.name, shell: terminal.shell, workingDirectory: terminal.workingDirectory, exited: terminal.exited })),
        );
      }
      writeTerminalSessions({ workspaces });
    }, SNAPSHOT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [terminals, terminalWorkspaceState, settings.terminalRestoreOnStartup]);

  useEffect(() => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId || activeWorkspaceTerminalIds.length > 0 || initializedWorkspaceIdsRef.current.has(workspaceId)) return;
    if (restorePlannedRef.current?.has(workspaceId)) return;
    initializedWorkspaceIdsRef.current.add(workspaceId);
    void startTerminal();
  }, [activeTerminalWorkspace?.id, activeWorkspaceTerminalIds.length, startTerminal]);

  const closeTerminal = useCallback(async (id: string, skipConfirm = false) => {
    if (pendingTerminalCloseIdsRef.current.has(id)) return;
    const terminal = terminalsRef.current.find((item) => item.id === id);
    if (!terminal) return;
    pendingTerminalCloseIdsRef.current.add(id);
    const inTauri = isTauri();
    try {
      if (inTauri && !terminal.exited && !skipConfirm) {
        let confirmed: boolean;
        try {
          confirmed = await confirm(
            `Close the live terminal session "${terminal.name}"? Running processes in this terminal may be interrupted.`,
            { title: "Close terminal session", kind: "warning" },
          );
        } catch (reason) {
          showToast(`Could not confirm terminal close: ${String(reason)}`);
          return;
        }
        if (!confirmed) return;
      }
      if (!terminalsRef.current.some((item) => item.id === id)) return;
      if (inTauri) {
        try { await invoke("close_terminal", { sessionId: id }); }
        catch (reason) { showToast(String(reason)); return; }
      }
      terminalsRef.current = terminalsRef.current.filter((item) => item.id !== id);
      setTerminals((current) => current.filter((item) => item.id !== id));
      setEditingTerminalId((current) => current === id ? null : current);
      setTerminalWorkspaceState((current) => ({
        ...current,
        workspaces: current.workspaces.map((workspace) => {
          if (!workspace.terminalIds.includes(id)) return workspace;
          const next = removeTerminalFromGroups({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, id);
          return syncTerminalGroups(workspace, next.groups, next.activeGroupId);
        }),
      }));
      setTerminalViews((current) => Object.fromEntries(Object.entries(current).map(([workspaceId, selectedId]) => [workspaceId, selectedId === id ? null : selectedId])));
    } finally {
      pendingTerminalCloseIdsRef.current.delete(id);
    }
  }, [showToast]);

  // Deleting a group closes every terminal inside it (after one confirmation) and then removes the group.
  const deleteTerminalGroup = useCallback(async (groupId: string) => {
    const workspace = activeTerminalWorkspace;
    const group = workspace?.groups.find((item) => item.id === groupId);
    if (!workspace || !group || workspace.groups.length <= 1) return;
    const count = group.terminalIds.length;
    const detail = count === 0 ? "" : ` and close its ${count} terminal${count === 1 ? "" : "s"}. Running processes may be interrupted`;
    if (!(await window.confirm(`Delete terminal group "${group.name}"${detail}?`))) return;
    for (const id of group.terminalIds) await closeTerminal(id, true);
    closeTerminalGroup(groupId);
  }, [activeTerminalWorkspace, closeTerminal, closeTerminalGroup]);

  // Picking a terminal in the sidebar: inside the current group it focuses that terminal; coming
  // from another group it keeps the target group's remembered view (a group shown as "all
  // terminals" stays that way and the terminal just becomes active).
  const selectTerminalFromSidebar = (groupId: string, terminalId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    setActiveMainView("terminals");
    const key = terminalViewKey(workspace.id, groupId);
    if (groupId === workspace.activeGroupId) {
      setTerminalViews((current) => ({ ...current, [key]: terminalId }));
      focusTerminal(terminalId);
      return;
    }
    chooseTerminalGroup(groupId);
    if (terminalViews[key]) { setTerminalViews((current) => ({ ...current, [key]: terminalId })); focusTerminal(terminalId); }
    else focusTerminal(terminalId);
  };

  const focusTerminal = useCallback((id: string) => {
    const owner = terminalWorkspaceState.workspaces.find((workspace) => workspace.terminalIds.includes(id));
    if (owner) {
      const group = owner.groups.find((item) => item.terminalIds.includes(id));
      if (group) updateTerminalWorkspace(owner.id, (workspace) => updateTerminalGroup(workspace, group.id, (current) => ({ ...current, activeTerminalId: id })));
    }
  }, [terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  const splitActiveTerminal = useCallback(async (direction: "horizontal" | "vertical", terminalId?: string) => {
    const workspace = activeTerminalWorkspace;
    const activeId = terminalId ?? workspace?.activeTerminalId;
    if (!workspace || !activeId) return;
    // A split stays in the group of the terminal it splits, so the prompt asks only for the folder.
    const created = await startTerminal(false, undefined, { folder: true, group: false });
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const group = current.groups.find((item) => item.id === current.activeGroupId);
      if (!group) return current;
      const existingIds = group.terminalIds.filter((id) => id !== created.id);
      const root = group.layout ?? buildTerminalLayout(existingIds);
      return updateTerminalGroup(current, group.id, (active) => ({ ...active, layout: splitTerminal(root, activeId, created.id, direction) }));
    });
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // A terminal for one group that the entry point already knows: with defaults off only the folder is asked (#44).
  const addTerminalToGroup = useCallback(async (groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    const created = await startTerminal(false, undefined, terminalOpenAsk("folderOnly"), groupId);
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (group) => ({ ...group, layout: buildTerminalLayout(group.terminalIds) })));
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // The general header button: no group is known, so with defaults off the prompt asks the group and the folder.
  const addTerminalToWorkspace = useCallback(async () => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) {
      await startTerminal();
      return;
    }
    const created = await startTerminal(false, undefined, terminalOpenAsk("pickGroupAndFolder"));
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (group) => ({ ...group, layout: buildTerminalLayout(group.terminalIds) })));
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // The empty group's New Terminal button: its group is the active one, so with defaults off only the folder is asked.
  const addTerminalToActiveGroup = useCallback(async () => {
    const workspace = activeTerminalWorkspace;
    if (workspace && settings.terminalUseDefaults !== true) {
      await addTerminalToGroup(workspace.activeGroupId);
      return;
    }
    await addTerminalToWorkspace();
  }, [activeTerminalWorkspace, addTerminalToGroup, addTerminalToWorkspace, settings.terminalUseDefaults]);

  // Renames a terminal from its sidebar row. It writes the same terminal name the pane rename saves, so the name persists the same way.
  const renameTerminalName = useCallback((terminalId: string, name: string) => {
    setTerminals((current) => current.map((terminal) => terminal.id === terminalId ? { ...terminal, name } : terminal));
  }, []);

  const moveTerminal = useCallback((sourceId: string, targetId: string) => {
    if (sourceId === targetId || !activeTerminalWorkspace) return;
    updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
      ...group,
      layout: group.layout ? swapTerminalPositions(group.layout, sourceId, targetId) : null,
      activeTerminalId: sourceId,
    })));
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const resizeLayoutSplit = useCallback((splitId: string, ratio: number) => {
    if (!activeTerminalWorkspace) return;
    updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
      ...group,
      layout: group.layout ? updateSplitRatio(group.layout, splitId, ratio) : null,
    })));
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const beginRenameTerminal = useCallback((terminal: TerminalSession) => {
    setEditingTerminalId(terminal.id);
    setTerminalNameDraft(terminal.name);
  }, []);

  const saveTerminalName = useCallback(() => {
    if (!editingTerminalId) return;
    const name = terminalNameDraft.trim();
    if (name) setTerminals((current) => current.map((terminal) => terminal.id === editingTerminalId ? { ...terminal, name } : terminal));
    setEditingTerminalId(null);
  }, [editingTerminalId, terminalNameDraft]);

  const cancelTerminalRename = useCallback(() => setEditingTerminalId(null), []);

  const activateWorkspace = useCallback((id: string) => {
    if (!terminalWorkspaceState.workspaces.some((workspace) => workspace.id === id)) return;
    setEditingTerminalId(null);
    setTerminalWorkspaceState((current) => ({ ...current, activeId: id }));
  }, [terminalWorkspaceState.workspaces]);

  const sendTerminalDirectoryCommand = useCallback((workspaceId: string, terminal: TerminalSession, path: string) => {
    const sessionKey = JSON.stringify([workspaceId, terminal.id]);
    const normalizedPath = navigator.userAgent.includes("Windows") ? path.replace(/\//g, "\\").toLocaleLowerCase() : path;
    const targets = terminalDirectoryTargetsRef.current;
    const writes = terminalDirectoryWritesRef.current;
    if (targets.get(sessionKey) === normalizedPath) return writes.get(sessionKey) ?? Promise.resolve();

    targets.set(sessionKey, normalizedPath);
    const previousWrite = writes.get(sessionKey) ?? Promise.resolve();
    const write = previousWrite.catch(() => undefined).then(async () => {
      if (targets.get(sessionKey) !== normalizedPath) return;
      await invoke<void>("write_terminal", { sessionId: terminal.id, data: changeDirectoryCommand(terminal.shell, path) });
    });
    writes.set(sessionKey, write);
    void write.then(
      () => { if (writes.get(sessionKey) === write) writes.delete(sessionKey); },
      () => {
        if (targets.get(sessionKey) === normalizedPath) targets.delete(sessionKey);
        if (writes.get(sessionKey) === write) writes.delete(sessionKey);
      },
    );
    return write;
  }, []);

  const activateWorkspaceFolder = useCallback(async (path: string, additions: string[] = [], options: { changeTerminalDirectory?: boolean } = {}) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    const rootChanged = workspace.rootPath !== path;
    updateTerminalWorkspace(workspace.id, (current) => {
      const folderPaths = mergeWorkspaceFolders(current.folderPaths, [...additions, ...(path ? [path] : [])]);
      return { ...current, folderPaths, rootPath: path && folderPaths.includes(path) ? path : "" };
    });
    if (!path || !rootChanged || options.changeTerminalDirectory === false || !isTauri()) return;
    const terminal = terminals.find((item) => item.id === workspace.activeTerminalId && workspace.terminalIds.includes(item.id));
    if (!terminal) return;
    try {
      await sendTerminalDirectoryCommand(workspace.id, terminal, path);
    } catch (reason) {
      showToast(`Could not change terminal working directory: ${String(reason)}`);
    }
  }, [activeTerminalWorkspace, sendTerminalDirectoryCommand, showToast, terminals, updateTerminalWorkspace]);
  const createWorkspace = useCallback(() => {
    const ordinal = terminalWorkspaceState.workspaces.length + 1;
    const name = window.prompt("Workspace name", `Workspace ${ordinal}`)?.trim();
    if (!name) return;
    if (terminalWorkspaceState.workspaces.some((workspace) => workspace.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("Choose a unique workspace name.");
      return;
    }
    const workspace: TerminalWorkspace = {
      id: crypto.randomUUID(),
      name,
      rootPath: "",
      folderPaths: [],
      terminalIds: [],
      activeTerminalId: null,
      layout: null,
      ...createInitialTerminalGroups(),
    };
    setTerminalWorkspaceState((current) => ({ workspaces: [...current.workspaces, workspace], activeId: workspace.id }));
  }, [showToast, terminalWorkspaceState.workspaces]);

  const renameWorkspace = useCallback(() => {
    if (!activeTerminalWorkspace) return;
    const name = window.prompt("Workspace name", activeTerminalWorkspace.name)?.trim();
    if (!name) return;
    if (terminalWorkspaceState.workspaces.some((workspace) => workspace.id !== activeTerminalWorkspace.id && workspace.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("Choose a unique workspace name.");
      return;
    }
    updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => ({ ...workspace, name }));
  }, [activeTerminalWorkspace, showToast, terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  const deleteWorkspace = useCallback(async () => {
    const target = activeTerminalWorkspace;
    if (!target || terminalWorkspaceState.workspaces.length <= 1) return;
    const unsavedTabs = (editorWorkspaces[target.id]?.tabs ?? []).filter(isEditorTabUnsaved);
    const unsavedWarning = unsavedTabs.length > 0
      ? ` Unsaved changes in ${unsavedTabs.map((tab) => tab.name).join(", ")} will be discarded.`
      : "";
    if (!(await window.confirm(`Delete workspace "${target.name}" and close its terminals?${unsavedWarning}`))) return;
    for (const key of [...editorOperationIdsRef.current.keys()]) {
      if ((JSON.parse(key) as [string, string])[0] === target.id) editorOperationIdsRef.current.delete(key);
    }
    setEditorWorkspaces((current) => {
      if (!(target.id in current)) return current;
      const { [target.id]: _removed, ...rest } = current;
      return rest;
    });

    const closeResults = await Promise.allSettled(target.terminalIds.map((id) => isTauri() ? invoke("close_terminal", { sessionId: id }) : Promise.resolve()));
    const failed = closeResults.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") showToast(`Could not close a workspace terminal: ${String(failed.reason)}`);
    setTerminals((current) => current.filter((terminal) => !target.terminalIds.includes(terminal.id)));
    setEditingTerminalId(null);
    setTerminalWorkspaceState((current) => {
      const workspaces = current.workspaces.filter((workspace) => workspace.id !== target.id);
      return { workspaces, activeId: current.activeId === target.id ? workspaces[0]?.id ?? "" : current.activeId };
    });
  }, [activeTerminalWorkspace, editorWorkspaces, showToast, terminalWorkspaceState.workspaces]);

  const addWorkspaceFolders = useCallback(async () => {
    if (!isTauri()) {
      showToast("Launch the desktop app to add workspace folders.");
      return;
    }
    if (!activeTerminalWorkspace) return;
    const selection = await open({
      directory: true,
      multiple: true,
      title: "Add Workspace Folders",
      defaultPath: repoPath || undefined,
    });
    const additions = selection === null ? [] : typeof selection === "string" ? [selection] : selection;
    if (additions.length === 0) return;
    dismissToast();
    await activateWorkspaceFolder(additions[additions.length - 1], additions, { changeTerminalDirectory: false });
  }, [activeTerminalWorkspace, activateWorkspaceFolder, dismissToast, repoPath, showToast]);

  const removeWorkspaceFolder = useCallback((path: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(path)) return;
    // Tabs under this folder close with it, so ask first and leave the folder in place if the user cancels.
    const folderTabs = (editorWorkspaces[workspace.id]?.tabs ?? []).filter((tab) => tab.root === path);
    const unsavedNames = folderTabs.filter(isEditorTabUnsaved).map((tab) => tab.name);
    const savingNames = folderTabs.filter((tab) => tab.isSaving).map((tab) => tab.name);
    const prompts = [
      unsavedNames.length > 0 ? `Discard unsaved changes to ${unsavedNames.join(", ")}?` : "",
      savingNames.length > 0 ? `${savingNames.join(", ")} still saving. Remove anyway? The save will finish in the background.` : "",
    ].filter(Boolean);
    if (prompts.length > 0 && !window.confirm(prompts.join("\n"))) return;
    if (folderTabs.length > 0) {
      const removedIds = new Set(folderTabs.map((tab) => tab.id));
      for (const tabId of removedIds) editorOperationIdsRef.current.delete(editorOperationKey(workspace.id, tabId));
      setEditorWorkspaces((current) => {
        const editor = current[workspace.id];
        if (!editor) return current;
        return { ...current, [workspace.id]: withoutEditorTabs(editor, removedIds) };
      });
    }
    const folderPaths = workspace.folderPaths.filter((folder) => folder !== path);
    const rootPath = workspace.rootPath === path ? folderPaths[folderPaths.length - 1] ?? "" : workspace.rootPath;
    updateTerminalWorkspace(workspace.id, (current) => ({
      ...current,
      folderPaths: current.folderPaths.filter((folder) => folder !== path),
      rootPath: current.rootPath === path ? rootPath : current.rootPath,
    }));
    if (workspace.rootPath !== path) return;
    if (!rootPath || !isTauri()) return;
    const terminal = terminals.find((item) => item.id === workspace.activeTerminalId && workspace.terminalIds.includes(item.id));
    if (!terminal) return;
    void sendTerminalDirectoryCommand(workspace.id, terminal, rootPath).catch((reason) => {
      showToast(`Could not change terminal working directory: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, editorWorkspaces, sendTerminalDirectoryCommand, showToast, terminals, updateTerminalWorkspace]);

  const createWorkspaceFile = useCallback(async (root: string, parentPath: string, name: string) => {
    if (!isTauri()) {
      showToast("Launch the desktop app to create files.");
      return;
    }
    try {
      await invoke<void>("write_workspace_text_file", { root, path: joinWorkspacePath(parentPath, name), content: "", expectedContent: "" });
      setWorkspaceFolderRefresh({ root, path: parentPath, nonce: Date.now() });
    } catch (reason) {
      showToast(String(reason));
    }
  }, [showToast]);

  const createWorkspaceFolder = useCallback(async (root: string, parentPath: string, name: string) => {
    if (!isTauri()) {
      showToast("Launch the desktop app to create folders.");
      return;
    }
    try {
      await invoke<void>("create_workspace_directory", { root, path: joinWorkspacePath(parentPath, name) });
      setWorkspaceFolderRefresh({ root, path: parentPath, nonce: Date.now() });
    } catch (reason) {
      showToast(String(reason));
    }
  }, [showToast]);

  const openTerminalAt = useCallback((root: string, folderPath: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(root)) return;
    void openFolderInNewTerminal({
      isDesktop: isTauri(),
      folderPath,
      createTerminalAt: (path) => startTerminal(true, path, { folder: false, group: true }),
      activateTerminal: (id) => {
        setTerminalViews((current) => ({ ...current, [terminalViewKey(workspace.id, lastTerminalGroupRef.current ?? workspace.activeGroupId)]: id }));
        setActiveMainView("terminals");
      },
      onDesktopRequired: () => showToast("Install Rust/Cargo and launch the desktop app with npm run tauri dev."),
    }).catch((reason: unknown) => {
      showToast(`Could not open terminal: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, startTerminal, showToast]);

  const revealInFileExplorer = useCallback((root: string, folderPath: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(root)) return;
    if (!isTauri()) {
      showToast("Launch the desktop app to reveal folders.");
      return;
    }
    void revealItemInDir(folderPath).catch((reason) => {
      showToast(`Could not reveal folder: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, showToast]);

  const copyWorkspacePath = useCallback((path: string) => {
    navigator.clipboard.writeText(path).catch(() => {
      showToast("Could not copy the path to the clipboard.");
    });
  }, [showToast]);

  const handleFolderContextAction = useCallback((action: FolderContextMenuAction, target: { root: string; path: string; isWorkspaceRoot: boolean }) => {
    switch (action) {
      case "new-file": {
        const name = window.prompt(`New file in ${target.path}`)?.trim();
        if (name) void createWorkspaceFile(target.root, target.path, name);
        return;
      }
      case "new-folder": {
        const name = window.prompt(`New folder in ${target.path}`)?.trim();
        if (name) void createWorkspaceFolder(target.root, target.path, name);
        return;
      }
      case "open-terminal":
        openTerminalAt(target.root, target.path);
        return;
      case "reveal":
        revealInFileExplorer(target.root, target.path);
        return;
      case "copy-path":
        copyWorkspacePath(target.path);
        return;
      case "remove-folder":
        removeWorkspaceFolder(target.path);
        return;
    }
  }, [copyWorkspacePath, createWorkspaceFile, createWorkspaceFolder, openTerminalAt, removeWorkspaceFolder, revealInFileExplorer]);
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const target = event.target;
      const isTerminalInput = target instanceof HTMLElement && target.matches(".xterm-helper-textarea");
      const isEditorInput = target instanceof HTMLElement && Boolean(target.closest(".monaco-code-editor"));
      const isTextEntry = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable);
      const consumeShortcut = () => { event.preventDefault(); event.stopPropagation(); };
      const hasAppModifier = event.ctrlKey || event.metaKey;
      const isQuickOpenShortcut = hasAppModifier && !event.altKey && !event.shiftKey && key === "p";
      if (isTextEntry && !isTerminalInput && !isEditorInput) {
        if (isQuickOpenShortcut) consumeShortcut();
        return;
      }
      const isKnownShortcut = hasAppModifier && !event.altKey && (
        (key === "p" && !event.shiftKey)
        || (event.shiftKey && ["t", "w", "h", "v", "g", "b", "tab"].includes(key))
      );
      if (event.repeat && key !== "tab") {
        if (isKnownShortcut) consumeShortcut();
        return;
      }
      if (isQuickOpenShortcut) {
        consumeShortcut();
        if (!settingsOpen && !quickOpenOpen) setQuickOpenOpen(true);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      if (terminalOpenPrompt) { consumeShortcut(); return; }
      if (event.shiftKey && key === "t") { consumeShortcut(); void startTerminal(); }
      else if (event.shiftKey && key === "w" && activeTerminalId) { consumeShortcut(); void closeTerminal(activeTerminalId); }
      else if (event.shiftKey && key === "h") { consumeShortcut(); void splitActiveTerminal("horizontal"); }
      else if (event.shiftKey && key === "v") { consumeShortcut(); void splitActiveTerminal("vertical"); }
      else if (event.shiftKey && key === "g") { consumeShortcut(); setActiveTool("changes"); setActiveMainView("code"); }
      else if (event.shiftKey && key === "b") { consumeShortcut(); setActiveTool("graph"); setActiveMainView("code"); }
      else if (key === "tab" && activeGroupTerminals.length > 1) {
        consumeShortcut();
        const index = activeGroupTerminals.findIndex((terminal) => terminal.id === activeTerminalId);
        const direction = event.shiftKey ? -1 : 1;
        const next = (index + direction + activeGroupTerminals.length) % activeGroupTerminals.length;
        const nextId = activeGroupTerminals[next].id;
        focusTerminal(nextId);
        if (focusedTerminalView && activeTerminalWorkspace) setTerminalViews((current) => ({ ...current, [activeViewKey]: nextId }));
      }
    };
    window.addEventListener("keydown", handleShortcut, true);
    return () => window.removeEventListener("keydown", handleShortcut, true);
  }, [activeTerminalId, activeTerminalWorkspace, activeGroupTerminals, closeTerminal, focusTerminal, focusedTerminalView, quickOpenOpen, settingsOpen, splitActiveTerminal, startTerminal, terminalOpenPrompt]);

  const activeTerminal = useMemo(
    () => terminals.find((terminal) => terminal.id === activeTerminalId),
    [activeTerminalId, terminals],
  );

  const activeEditorGroup = activeEditorWorkspace.groups.find((group) => group.id === activeEditorWorkspace.activeGroupId);
  const activeEditorTab = activeEditorWorkspace.tabs.find((tab) => tab.id === activeEditorGroup?.activeTabId);
  const titlebarBreadcrumb = activeMainView === "terminals"
    ? `Terminal · ${activeTerminalGroup?.name ?? "Terminal"}`
    : activeEditorTab ? `Editor · ${activeEditorTab.name}` : "Editor";

  return (
    <main className="app-shell" data-theme={settings.theme} style={{ "--editor-font-family": settings.editorFontFamily, "--editor-font-size": settings.editorFontSize + "px", "--terminal-font-family": settings.terminalFontFamily, "--terminal-font-size": settings.terminalFontSize + "px", "--terminal-scrollback": String(settings.terminalScrollback ?? DEFAULT_TERMINAL_SCROLLBACK), "--terminal-gpu-rendering": normalizeTerminalGpuRendering(settings.terminalGpuRendering) ? "on" : "off" } as CSSProperties}>
      <WindowTitleBar breadcrumb={titlebarBreadcrumb} appsOpen={appPanelOpen} onToggleApps={() => setAppPanel(!appPanelOpen)} />

      <div className="shell-body" ref={shellBodyRef}>
      <PanelGroup direction="horizontal" className="workspace">
        <Panel ref={toolsPanelRef} defaultSize={SIDEBAR_DEFAULT_PERCENT} onResize={(size) => { sidebarPercentRef.current = size; sidebarReadyRef.current = true; }} onCollapse={() => { sidebarCollapsedRef.current = true; }} onExpand={() => { sidebarCollapsedRef.current = false; }} minSize={sidebarLimitPercent(SIDEBAR_MIN_PX, workspaceWidth)} maxSize={sidebarLimitPercent(SIDEBAR_MAX_PX, workspaceWidth)} collapsible collapsedSize={5000 / Math.max(920, workspaceWidth)} className="tools-panel" data-autohide-collapsed={toolsPanelCollapsed ? "true" : "false"} onPointerDownCapture={(event) => {
          sidebarPressEventRef.current = event.nativeEvent;
        }} onBlurCapture={(event) => {
          // Focus moving to another sidebar control or popup keeps it open; so does a focus change caused by a press inside.
          const next = event.relatedTarget as Element | null;
          if (!toolPanelAutoHide || sidebarPointerRef.current) return;
          if (next && (event.currentTarget.contains(next) || next.closest(SIDEBAR_POPUP_SELECTOR))) return;
          toolsPanelRef.current?.collapse();
          setToolsPanelCollapsed(true);
        }}>
          <div className="workspace-tool-layout">
            <nav className="tool-sidebar" aria-label="Workspace tools">
              {TOOL_GROUPS.map((group) => <Fragment key={group.id}>
                {group.id === "git" && <div className="tool-sidebar-separator" aria-hidden="true" />}
                <button className={`tool-sidebar-item main-btn ${activeToolGroup.id === group.id ? "selected" : ""}`} onClick={(event) => handleToolClick(lastToolByGroupRef.current[group.id], event.detail)} type="button" aria-label={group.label} aria-pressed={activeToolGroup.id === group.id} title={`${group.label} · Double-click to toggle panel`}>
                  <span className="tool-sidebar-icon" aria-hidden="true">{tools.find((tool) => tool.id === group.toolIds[0])?.icon}</span>
                  <span className="tool-sidebar-label">{group.label}</span>
                </button>
              </Fragment>)}
              <button className="tool-sidebar-settings" type="button" aria-label="Help & Settings" title="Help & Settings" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
                <span className="tool-sidebar-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></span>
              </button>
              <button className="tool-sidebar-autohide" type="button" aria-label={toolPanelAutoHide ? "Disable automatic hiding of workspace panel" : "Automatically hide workspace panel"} aria-pressed={toolPanelAutoHide} title={toolPanelAutoHide ? "Keep workspace panel visible" : "Automatically hide workspace panel"} onClick={() => setToolPanelAutoHide((enabled) => !enabled)}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
              </button>
              <button className="tool-sidebar-version" type="button" aria-label={`Version v${CURRENT_VERSION}`} title="Version notes" aria-haspopup="dialog" onClick={() => setReleaseNotesOpen(true)}>v{CURRENT_VERSION}</button>
            </nav>
            <div className="workspace-sidebar-content">
            <section className="tool-content" aria-label={tools.find((tool) => tool.id === activeTool)?.label}>
              {activeTool === "terminal" || activeTool === "explorer" ? <WorkspacePanel key={activeTerminalWorkspace?.id ?? ""} toolSwitch={primaryToolSwitch} mode={activeTool === "terminal" ? "terminal" : "files"} terminalLayoutMode={terminalLayoutMode} onChangeTerminalLayoutMode={changeTerminalLayoutMode} activeTerminalGroupName={activeTerminalGroup?.name ?? "Terminal"} editorLayoutMode={editorLayoutMode} onChangeEditorLayoutMode={changeEditorLayoutMode} onGoToFile={() => { if (!settingsOpen) setQuickOpenOpen(true); }} onCreateEditorGroup={createEditorGroup} workspaces={terminalWorkspaceState.workspaces} activeWorkspaceId={activeTerminalWorkspace?.id ?? ""} onActivateWorkspace={activateWorkspace} onCreateWorkspace={createWorkspace} onRenameWorkspace={renameWorkspace} onDeleteWorkspace={() => void deleteWorkspace()} folders={workspaceFolders} activePath={repoPath} onAdd={() => void addWorkspaceFolders()} onActivate={(path) => void activateWorkspaceFolder(path, [], { changeTerminalDirectory: false })} onRemove={removeWorkspaceFolder} collapseOtherFolders={settings.collapseOtherFolders} onOpenFile={(root, entry) => void openEditorFile({ id: `workspace:${root}:${entry.path}`, root, path: entry.path, name: entry.name, size: entry.size ?? undefined })} onFolderContextAction={handleFolderContextAction} refreshRequest={workspaceFolderRefresh} terminalGroups={activeTerminalWorkspace?.groups ?? []} activeTerminalGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} activeTerminalId={activeTerminalId ?? ""} terminals={activeWorkspaceTerminals} onCreateTerminalGroup={addTerminalGroup} onCloseTerminalGroup={closeTerminalGroup} onDeleteTerminalGroup={deleteTerminalGroup} onRenameTerminalGroup={renameTerminalGroup} onSelectTerminalGroup={(groupId) => { chooseTerminalGroup(groupId); setActiveMainView("terminals"); }} onSelectTerminal={selectTerminalFromSidebar} onAddTerminal={() => { setActiveMainView("terminals"); selectTerminalView(null); void addTerminalToWorkspace(); }} onAddTerminalToGroup={(groupId) => {
          // Defaults on: unchanged (the selected row adds with the defaults, another row only selects).
          // Defaults off: the row's group is known, so only the folder is asked and the terminal lands in that group.
          if (settings.terminalUseDefaults !== true) { setActiveMainView("terminals"); selectTerminalView(null); void addTerminalToGroup(groupId); return; }
          if (groupId === activeTerminalWorkspace?.activeGroupId) { setActiveMainView("terminals"); selectTerminalView(null); void addTerminalToWorkspace(); return; }
          chooseTerminalGroup(groupId);
        }} agentUsageEnabled={settings.agentUsageEnabled} terminalUsageOpen={terminalUsageOpen} onToggleTerminalUsage={() => { setActiveMainView("terminals"); setTerminalUsageOpen((open) => !open); }} onRenameTerminal={(groupId, terminal) => { selectTerminalFromSidebar(groupId, terminal.id); beginRenameTerminal(terminal); }} onRenameTerminalName={renameTerminalName} onMoveTerminal={moveTerminalToGroup} onCloseTerminal={(terminalId) => void closeTerminal(terminalId)} /> : activeTool === "changes" ? <><div className="git-tool-switch">{primaryToolSwitch}</div><GitChanges key={activeTerminalWorkspace?.id ?? ""} repoPaths={workspaceFolders} onOpenRepository={() => void addWorkspaceFolders()} onOpenFile={(root, relativePath) => { const absolute = joinRepoPath(root, relativePath); void openEditorFile({ id: `workspace:${root}:${absolute}`, root, path: absolute, name: relativePath.split("/").pop() ?? relativePath }); }} onOpenDiff={(root, change, staged) => void openEditorFile({ id: `gitdiff:${root}:${staged ? "index" : "worktree"}:${change.path}`, root, path: change.path, name: change.path.split(/[\\/]/).pop() ?? change.path, view: "diff", diffStaged: staged })} onOpenCommitFile={(root, commit, file) => openCommitFileInEditor(commit, file, root)} onError={showToast} /></> : <><div className="git-tool-switch">{primaryToolSwitch}</div><GitGraphPanel key={activeTerminalWorkspace?.id ?? ""} repoPaths={workspaceFolders} onOpenRepository={() => void addWorkspaceFolders()} onError={showToast} onOpenFile={openCommitFileInEditor} /></>}
            </section>
            </div>
          </div>
        </Panel>
        <PanelResizeHandle className="resize-handle" aria-label="Resize developer tools" onDragging={(dragging) => {
          // Only a finished drag is a user choice: remember it in px against the current workspace width.
          if (dragging || sidebarCollapsedRef.current) return;
          sidebarPxRef.current = sidebarPercentRef.current * workspaceWidthRef.current / 100;
        }} />
        <Panel minSize={35} className="terminal-panel">
          <WorkspaceViewLayout activeView={activeMainView} code={<CodeWorkspace
            settings={settings}
            onChooseLanguages={() => { setSettingsInitialSection("languages"); setSettingsOpen(true); }}
            onConfirmLanguages={() => setSettings((current) => ({ ...current, languageSetupComplete: true }))}
            key={activeTerminalWorkspace?.id ?? ""}
            workspaceId={activeTerminalWorkspace?.id ?? ""}
            tabs={activeEditorWorkspace.tabs}
            groups={activeEditorWorkspace.groups}
            activeGroupId={activeEditorWorkspace.activeGroupId}
            onSelect={selectEditorTab}
            onActivateGroup={activateEditorGroup}
            onClose={closeEditorTab}
            onChange={updateEditorFileContent}
            onSave={(tabId) => void saveEditorFile(tabId)}
            onMoveTab={moveEditorTab}
            onCloseGroup={closeEditorGroup}
            onModeState={registerEditorLayoutControl}
          />} terminal={<div className={`terminal-workspace-view${terminalUsageOpen ? " has-terminal-usage" : ""}`}>
          <section className="terminal-surface" aria-label="Terminal workspace">
            <TerminalWorkspaceLayout layout={layout} focusedTerminalId={focusedTerminalView && activeGroupTerminalIds.includes(focusedTerminalView) ? focusedTerminalView : null} terminals={activeWorkspaceTerminals} visibleTerminalIds={activeGroupTerminalIds} workspaceId={`${activeTerminalWorkspace?.id ?? ""}:${activeTerminalGroup?.id ?? ""}`} onDockToTiledLayout={dockTerminalToTiledLayout} onModeState={registerFloatingLayoutControl} activeTerminalId={activeTerminalId} onLinkHint={showToast} onFocus={focusTerminal} onExit={handleTerminalExit} onClose={closeTerminal} onMove={moveTerminal} onResize={resizeLayoutSplit} groups={activeTerminalWorkspace?.groups ?? []} activeGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} editingTerminalId={editingTerminalId} terminalNameDraft={terminalNameDraft} nameInputRef={terminalNameInputRef} onBeginRename={beginRenameTerminal} onChangeRenameDraft={setTerminalNameDraft} onSaveRename={saveTerminalName} onCancelRename={cancelTerminalRename} onMoveToGroup={moveTerminalToGroup} onSplit={(terminalId) => void splitActiveTerminal("horizontal", terminalId)} onShowAll={() => selectTerminalView(null)} />
            {activeGroupTerminalIds.length === 0 && <div className="terminal-placeholder"><div className="welcome-title">Terminal group is empty</div><p>Add a terminal to get started.</p><button className="primary-button" onClick={() => void addTerminalToActiveGroup()} type="button">New Terminal</button></div>}

            <div className="pane-live-status" aria-live="polite" aria-atomic="true">{activeTerminal ? activeTerminal.name + ", " + activeTerminal.shellLabel : "No terminal"}</div>
          </section>
          {terminalUsageOpen && <div id="terminal-resource-panel" className="terminal-resource-panel">
            <TerminalResourceGraph enabled={true} workspaceName={activeTerminalWorkspace?.name ?? "Workspace"} terminals={activeWorkspaceTerminals} activeTerminalId={activeTerminalId} onFocusTerminal={(id) => {
              if (activeMainView !== "terminals") setActiveMainView("terminals");
              if (focusedTerminalView && focusedTerminalView !== id) selectTerminalView(id);
              else if (id !== activeTerminalId) focusTerminal(id);
            }} />
          </div>}
          </div>} />
        </Panel>
      </PanelGroup>
      <AppPanelDock open={appPanelOpen} onClose={() => setAppPanel(false)} />
      </div>
      {quickOpenOpen && <QuickOpenDialog
        workspaces={terminalWorkspaceState.workspaces}
        activeWorkspaceId={activeTerminalWorkspace?.id ?? null}
        scope={settings.quickOpenScope}
        onClose={() => setQuickOpenOpen(false)}
        onOpen={(file: QuickOpenFile) => {
          const workspaceExists = terminalWorkspaceState.workspaces.some((workspace) => workspace.id === file.workspaceId);
          if (!workspaceExists) return;
          activateWorkspace(file.workspaceId);
          setQuickOpenOpen(false);
          void openEditorFile({ id: `workspace:${file.root}:${file.path}`, root: file.root, path: file.path, name: file.name, size: file.size ?? undefined }, file.workspaceId);
        }}
      />}
      {terminalOpenPrompt && <TerminalOpenDialog ask={terminalOpenPrompt.ask} folders={folderChoices(activeTerminalWorkspace?.rootPath ?? "", activeTerminalWorkspace?.folderPaths ?? [], readRecentTerminalFolders())} initialFolder={terminalOpenPrompt.folder ?? activeTerminalWorkspace?.rootPath ?? null} groups={activeTerminalWorkspace?.groups ?? []} activeGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} fixedGroupId={terminalOpenPrompt.groupId} automaticNameFor={(groupId) => groupId === null ? automaticTerminalName([]) : automaticTerminalName(activeTerminalWorkspace?.groups.find((group) => group.id === groupId)?.terminalIds ?? [])} onBrowse={browseTerminalFolder} onConfirm={finishTerminalOpenPrompt} onCancel={() => finishTerminalOpenPrompt(null)} />}
      {closePrompt && <CloseAppsDialog text={closePrompt.text} onChoose={closePrompt.answer} />}
      {releaseNotesOpen && <ReleaseNotesDialog onClose={() => setReleaseNotesOpen(false)} />}
      {settingsOpen && <SettingsDialog initialSection={settingsInitialSection} settings={settings} shortcuts={HELP_SHORTCUTS} onSettingsChange={setSettings} onClose={closeSettings} />}
      {toast && <div className={`app-toast app-toast--${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"} aria-live={toast.kind === "error" ? "assertive" : "polite"} aria-atomic="true"><span>{toast.message}</span><button aria-label="Dismiss notification" onClick={dismissToast} type="button">×</button></div>}
    </main>
  );
}

function normalizeTreePath(path: string) {
  const normalized = path.replace(/[\\/]+/g, "\\").toLowerCase();
  return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
}

function isSameOrDescendantTreePath(parent: string, child: string) {
  const normalizedParent = normalizeTreePath(parent);
  const normalizedChild = normalizeTreePath(child);
  return normalizedChild === normalizedParent || normalizedChild.startsWith(normalizedParent.endsWith("\\") ? normalizedParent : `${normalizedParent}\\`);
}

// Must stay in sync with the marker emitted by src-tauri/src/workspace_fs.rs
// when a path no longer exists on disk: the explorer silently drops tree
// entries carrying it instead of showing an inline error banner.
const WORKSPACE_ITEM_MISSING_MARKER = "Workspace item no longer exists";

function isWorkspaceItemMissing(reason: unknown): boolean {
  return String(reason).includes(WORKSPACE_ITEM_MISSING_MARKER);
}

function WorkspacePanel({ toolSwitch, mode, terminalLayoutMode, onChangeTerminalLayoutMode, activeTerminalGroupName, editorLayoutMode, onChangeEditorLayoutMode, onGoToFile, onCreateEditorGroup, workspaces, activeWorkspaceId, onActivateWorkspace, onCreateWorkspace, onRenameWorkspace, onDeleteWorkspace, folders, activePath, onAdd, onActivate, onRemove, onOpenFile, onFolderContextAction, refreshRequest, collapseOtherFolders, terminalGroups, activeTerminalGroupId, activeTerminalId, terminals, onCreateTerminalGroup, onCloseTerminalGroup, onDeleteTerminalGroup, onRenameTerminalGroup, onSelectTerminalGroup, onSelectTerminal, onAddTerminal, onAddTerminalToGroup, agentUsageEnabled, terminalUsageOpen, onToggleTerminalUsage, onRenameTerminal, onRenameTerminalName, onMoveTerminal, onCloseTerminal }: { toolSwitch: ReactElement; mode: "terminal" | "files"; terminalLayoutMode: TerminalLayoutMode; onChangeTerminalLayoutMode: (mode: TerminalLayoutMode) => void; activeTerminalGroupName: string; editorLayoutMode: EditorLayoutMode; onChangeEditorLayoutMode: (mode: EditorLayoutMode) => void; onGoToFile: () => void; onCreateEditorGroup: () => void; workspaces: TerminalWorkspace[]; activeWorkspaceId: string; onActivateWorkspace: (id: string) => void; onCreateWorkspace: () => void; onRenameWorkspace: () => void; onDeleteWorkspace: () => void; folders: string[]; activePath: string; onAdd: () => void; onActivate: (path: string) => void; onRemove: (path: string) => void; onOpenFile: (root: string, entry: WorkspaceEntry) => void; onFolderContextAction: (action: FolderContextMenuAction, target: { root: string; path: string; isWorkspaceRoot: boolean }) => void; refreshRequest: { root: string; path: string; nonce: number } | null; collapseOtherFolders: boolean; terminalGroups: TerminalGroup[]; activeTerminalGroupId: string; activeTerminalId: string; terminals: TerminalSession[]; onCreateTerminalGroup: () => void; onCloseTerminalGroup: (groupId: string) => void; onDeleteTerminalGroup: (groupId: string) => void; onRenameTerminalGroup: (workspaceId: string, groupId: string, name: string) => void; onSelectTerminalGroup: (groupId: string) => void; onSelectTerminal: (groupId: string, terminalId: string) => void; onAddTerminal: () => void;
  /** A group row's add button: the group is known, so only the folder is asked (defaults off). */
  onAddTerminalToGroup: (groupId: string) => void; agentUsageEnabled: boolean; terminalUsageOpen: boolean; onToggleTerminalUsage: () => void; onRenameTerminal: (groupId: string, terminal: TerminalSession) => void; onRenameTerminalName: (terminalId: string, name: string) => void; onMoveTerminal: (terminalId: string, groupId: string) => void; onCloseTerminal: (terminalId: string) => void }) {
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [entriesByPath, setEntriesByPath] = useState<Record<string, WorkspaceEntry[]>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [errorsByPath, setErrorsByPath] = useState<Record<string, string>>({});
  /** The sidebar terminal whose name is being edited; its row is drawn without a button around the field. */
  const [renamingTerminalId, setRenamingTerminalId] = useState<string | null>(null);
  const [contextTarget, setContextTarget] = useState<FolderContextMenuTarget | null>(null);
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
  const loadedPathsRef = useRef(new Set<string>());
  const pendingPathsRef = useRef(new Set<string>());
  const treeGenerationRef = useRef(0);
  const metaByPathRef = useRef(new Map<string, { root: string; parentPath: string | null }>());
  const expandedPathsRef = useRef(expandedPaths);
  const folderSignature = folders.join("\u0000");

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

  useEffect(() => {
    expandedPathsRef.current = expandedPaths;
  }, [expandedPaths]);

  // Silently removes a tree entry that no longer exists on disk, together
  // with its cached state, so the tree mirrors the disk without an error.
  const dropMissingPath = useCallback((path: string) => {
    const meta = metaByPathRef.current.get(path);
    metaByPathRef.current.delete(path);
    loadedPathsRef.current.delete(path);
    pendingPathsRef.current.delete(path);
    setEntriesByPath((current) => {
      const next = { ...current };
      if (meta?.parentPath && next[meta.parentPath]) {
        next[meta.parentPath] = next[meta.parentPath].filter((entry) => entry.path !== path);
      }
      delete next[path];
      return next;
    });
    setExpandedPaths((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setLoadingPaths((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setErrorsByPath((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
  }, []);

  const loadDirectory = useCallback(async (root: string, path: string, options: { parentPath?: string; force?: boolean } = {}) => {
    if (!isTauri()) {
      setErrorsByPath((current) => ({ ...current, [path]: "File browsing is available in the desktop app." }));
      return;
    }
    if (pendingPathsRef.current.has(path)) return;
    if (!options.force && loadedPathsRef.current.has(path)) return;
    const generation = treeGenerationRef.current;
    metaByPathRef.current.set(path, { root, parentPath: options.parentPath ?? null });
    pendingPathsRef.current.add(path);
    setLoadingPaths((current) => ({ ...current, [path]: true }));
    setErrorsByPath((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    try {
      const entries = await invoke<WorkspaceEntry[]>("list_workspace_directory", { root, path });
      if (generation !== treeGenerationRef.current) return;
      setEntriesByPath((current) => ({ ...current, [path]: entries }));
      loadedPathsRef.current.add(path);
    } catch (reason) {
      if (generation !== treeGenerationRef.current) return;
      if (isWorkspaceItemMissing(reason) && options.parentPath) {
        dropMissingPath(path);
        return;
      }
      setErrorsByPath((current) => ({ ...current, [path]: String(reason) }));
    } finally {
      pendingPathsRef.current.delete(path);
      if (generation === treeGenerationRef.current) setLoadingPaths((current) => ({ ...current, [path]: false }));
    }
  }, [dropMissingPath]);

  // Re-reads every currently expanded directory so the tree reflects disk
  // changes that happened outside the app (focus regain, fs watcher events).
  const refreshExpandedDirectories = useCallback(() => {
    for (const [path, expanded] of Object.entries(expandedPathsRef.current)) {
      if (!expanded) continue;
      const meta = metaByPathRef.current.get(path);
      void loadDirectory(meta?.root ?? path, path, { force: true, parentPath: meta?.parentPath ?? undefined });
    }
  }, [loadDirectory]);

  useEffect(() => {
    treeGenerationRef.current += 1;
    loadedPathsRef.current.clear();
    pendingPathsRef.current.clear();
    metaByPathRef.current.clear();
    setExpandedPaths({});
    setEntriesByPath({});
    setLoadingPaths({});
    setErrorsByPath({});
  }, [folderSignature]);

  // Watch the workspace roots so external changes (deletes, renames, creates
  // from other apps) refresh the tree without manual interaction.
  useEffect(() => {
    if (!isTauri() || folders.length === 0) return;
    void invoke("watch_workspace_roots", { roots: folders }).catch(() => {});
  }, [folderSignature]);

  useEffect(() => {
    if (!activePath || !folders.includes(activePath)) return;
    setExpandedPaths((current) => collapseOtherFolders ? { [activePath]: true } : ({ ...current, [activePath]: true }));
    void loadDirectory(activePath, activePath);
  }, [activePath, collapseOtherFolders, folderSignature, loadDirectory]);

  const toggleDirectory = useCallback((root: string, path: string, parentPath: string | null) => {
    const expand = !expandedPaths[path];
    setExpandedPaths((current) => {
      if (!expand) return { ...current, [path]: false };
      if (!collapseOtherFolders) return { ...current, [path]: true };
      const ancestors = Object.keys(current).filter((candidate) =>
        current[candidate] && isSameOrDescendantTreePath(root, candidate) && isSameOrDescendantTreePath(candidate, path),
      );
      return Object.fromEntries([...ancestors, path].map((candidate) => [candidate, true]));
    });
    // Re-read on every expand so a folder that disappeared or changed while
    // collapsed is reconciled with the disk before its children are shown.
    if (expand) void loadDirectory(root, path, { force: true, parentPath: parentPath ?? undefined });
  }, [collapseOtherFolders, expandedPaths, loadDirectory]);

  useEffect(() => {
    if (!refreshRequest) return;
    void loadDirectory(refreshRequest.root, refreshRequest.path, { force: true });
  }, [loadDirectory, refreshRequest]);

  // The backend batches raw fs events; a single trailing refresh per burst is
  // enough since every refresh re-reads the current disk state.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    let debounceTimer: number | undefined;
    const scheduleRefresh = () => {
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => refreshExpandedDirectories(), 250);
    };
    void (async () => {
      try {
        const unlistenFsChanged = await listen<string[]>("workspace-fs-changed", (event) => {
          if (event.payload.length > 0) scheduleRefresh();
        });
        if (cancelled) {
          unlistenFsChanged();
          return;
        }
        unlisteners.push(unlistenFsChanged);
        const unlistenFocus = await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
          if (focused) refreshExpandedDirectories();
        });
        if (cancelled) {
          unlistenFocus();
          return;
        }
        unlisteners.push(unlistenFocus);
      } catch {
        // Refresh listeners are best effort; expand-time re-reads still cover
        // the core reconciliation.
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [refreshExpandedDirectories]);

  const openFolderContextMenu = useCallback((root: string, path: string, isWorkspaceRoot: boolean, event: React.MouseEvent) => {
    event.preventDefault();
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
        if (contextTarget) onFolderContextAction(action, { root: contextTarget.root, path: contextTarget.path, isWorkspaceRoot: contextTarget.isWorkspaceRoot });
      }}
    />
  </div>;
}

function WorkspaceTreeNode({ entry, depth, expanded, children, loading, error, onToggle, onRetry, onOpen, onContextMenu, renderChildren }: {
  entry: WorkspaceEntry;

  depth: number;
  expanded: boolean;
  children: WorkspaceEntry[];
  loading: boolean;
  error: string | null;
  onToggle: () => void;
  onRetry: () => void;
  onOpen: (button: HTMLButtonElement) => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  renderChildren: (entries: WorkspaceEntry[], depth: number) => ReactElement[];
}) {
  const extension = entry.extension ?? entry.name.split(".").pop() ?? "file";
  return <div className="workspace-tree-node" role="treeitem" aria-level={depth + 1} aria-expanded={entry.isDir ? expanded : undefined}>
    <div className={`workspace-tree-row ${entry.isDir ? "directory" : "file"}`} style={{ paddingLeft: 6 + depth * 16, "--tree-guide-width": `${depth * 16}px`, "--tree-branch-start": `${depth * 16 - 1}px` } as CSSProperties} onContextMenu={entry.isDir ? onContextMenu : undefined}>
      {entry.isDir ? <button className="workspace-tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`} aria-expanded={expanded} onClick={onToggle} type="button"><ChevronGlyph open={expanded} /></button> : <span className="workspace-tree-toggle-spacer" />}
      {entry.isDir ? <button className="workspace-tree-entry" onClick={onToggle} title={entry.path} type="button"><span className="workspace-tree-file-icon folder" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M1.75 4.5a1 1 0 0 1 1-1h3.1l1.4 1.5h5.9a1 1 0 0 1 1 1v6.4H1.75z" /></svg></span><span className="workspace-tree-name">{entry.name}</span></button> : <button className="workspace-tree-entry" onClick={(event) => onOpen(event.currentTarget)} title={entry.path} type="button"><span className={`workspace-tree-file-icon ext-${extension.replace(/[^a-z0-9]/gi, "").toLowerCase()}`} aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg></span><span className="workspace-tree-name">{entry.name}</span><span className="workspace-tree-size">{entry.size === null ? "" : formatFileSize(entry.size)}</span></button>}
    </div>
    {entry.isDir && expanded && <div className="workspace-tree-children" role="group">
      {loading && <div className="workspace-tree-message" style={{ paddingLeft: 25 + depth * 12 }}>Loading folder…</div>}
      {error && <div className="workspace-tree-error" style={{ paddingLeft: 25 + depth * 12 }}><span>{error}</span><button onClick={onRetry} type="button">Retry</button></div>}
      {!loading && !error && children.length === 0 && <div className="workspace-tree-message" style={{ paddingLeft: 25 + depth * 12 }}>This folder is empty.</div>}
      {renderChildren(children, depth + 1)}
    </div>}
  </div>;
}

function ChevronGlyph({ open }: { open: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"} /></svg>;
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
/** One opened folder. `info` is undefined while its Git state is still being read, null when it is not inside a repository. */
type RepositoryEntry = { path: string; info: RepositoryInfo | null | undefined };

function repositoryKey(root: string): string {
  return root.replaceAll("\\", "/").replace(/\/+$/, "").toLocaleLowerCase();
}

/**
 * Every opened folder is read on its own, so each result lands as soon as it is ready instead of waiting
 * for the slowest one. Results from earlier reads stay on screen during a refresh, so cards do not flash.
 */
function useRepositoryEntries(repoPaths: string[], refreshNonce = 0): RepositoryEntry[] {
  const pathsKey = [...new Set(repoPaths.filter(Boolean))].join("\n");
  const paths = useMemo(() => (pathsKey && isTauri() ? pathsKey.split("\n") : []), [pathsKey]);
  const [results, setResults] = useState<Record<string, RepositoryInfo | null>>({});
  useEffect(() => {
    let cancelled = false;
    // Forget results of folders that were removed, so a folder added back later waits for its own read.
    setResults((current) => {
      const kept = Object.keys(current).filter((path) => paths.includes(path));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept.map((path) => [path, current[path]]));
    });
    for (const path of paths) {
      void invoke<RepositoryInfo>("git_repository_info", { path })
        .catch((): null => null)
        .then((info) => {
          if (!cancelled) setResults((current) => ({ ...current, [path]: info?.root ? info : null }));
        });
    }
    return () => { cancelled = true; };
  }, [paths, refreshNonce]);
  return paths.map((path) => ({ path, info: results[path] }));
}

/**
 * Entries to draw in order: loading folders keep their place, non-repositories and duplicate roots are dropped.
 * A loading folder is also dropped when it sits at, or inside, a root that is already shown, since it will resolve to that card.
 */
function visibleRepositoryEntries(entries: RepositoryEntry[]): RepositoryEntry[] {
  const shownRoots = entries.flatMap((entry) => (entry.info ? [repositoryKey(entry.info.root)] : []));
  const seen = new Set<string>();
  return entries.flatMap((entry) => {
    if (entry.info === null) return [];
    if (entry.info === undefined) {
      const key = repositoryKey(entry.path);
      const covered = shownRoots.some((root) => key === root || key.startsWith(root + "/"));
      return covered ? [] : [entry];
    }
    const key = repositoryKey(entry.info.root);
    if (seen.has(key)) return [];
    seen.add(key);
    return [entry];
  });
}

function readyRepositories(entries: RepositoryEntry[]): RepositoryInfo[] {
  return visibleRepositoryEntries(entries).flatMap((entry) => (entry.info ? [entry.info] : []));
}

/** A repository folder whose Git state is still being read: its name and a loading line hold its place in the list. */
function PendingRepositoryCard({ path }: { path: string }) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return <section className="git-repository-section is-loading" aria-busy="true">
    <header className="git-repository-heading"><div className="git-repository-toggle is-static" title={path}><span className="git-repository-name"><strong>{name}</strong></span></div></header>
    <LoadingState label="Loading repository…" centered />
  </section>;
}

function repoLabel(info: RepositoryInfo): string {
  return info.root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || info.root;
}

function GitGraphPanel({ repoPaths, onOpenRepository, onError, onOpenFile }: { repoPaths: string[]; onOpenRepository: () => void; onError: (message: string) => void; onOpenFile: (commit: CommitInfo, file: CommitFileChange, root: string) => void }) {
  const [refreshNonce, setRefreshNonce] = useState(0);
  const entries = useRepositoryEntries(repoPaths, refreshNonce);
  const repositories = readyRepositories(entries);
  const loading = entries.some((entry) => entry.info === undefined);
  const [selectedRoot, setSelectedRoot] = useState("");
  const selected = repositories.find((info) => info.root === selectedRoot) ?? repositories[0] ?? null;
  // Pin the repository shown by default, so one that resolves later cannot move the graph. Only a user pick or removing the shown repository changes it.
  if (selected && selected.root !== selectedRoot) setSelectedRoot(selected.root);
  if (!selected && loading) return <LoadingState label="Loading repositories…" />;
  if (!selected) {
    return <div className="g-empty-repo">
      <h2>{repoPaths.length ? "No Git repository found" : "History unavailable"}</h2>
      <p>{repoPaths.length ? "Add a folder that belongs to a Git repository to browse its commit graph." : "Open a folder to browse its commit graph."}</p>
      <button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button>
    </div>;
  }
  return <div className="gg-panel">
    {repositories.length > 1 && <label className="gg-repo-picker"><span>Repository</span>
      <select aria-label="Select repository" value={selected.root} onChange={(event) => setSelectedRoot(event.target.value)}>
        {repositories.map((info) => <option key={info.root} value={info.root}>{repoLabel(info)}{info.branch ? ` · ${info.branch}` : ""}</option>)}
      </select>
    </label>}
    <div className="gg-branch-switch"><BranchPicker key={selected.root} repoPath={selected.root} currentBranch={selected.branch ?? ""} onChanged={() => setRefreshNonce((value) => value + 1)} onError={onError} /></div>
    <GitGraphBranches key={selected.root} repoPath={selected.root} reloadKey={refreshNonce} currentBranch={selected.branch ?? ""} onError={onError} onOpenFile={(commit, file) => onOpenFile(commit, file, selected.root)} />
  </div>;
}

function GitChanges({ repoPaths, onOpenRepository, onOpenDiff, onOpenFile, onOpenCommitFile, onError }: { repoPaths: string[]; onOpenRepository: () => void; onOpenDiff: (root: string, change: FileChange, staged: boolean) => void; onOpenFile: (root: string, relativePath: string) => void; onOpenCommitFile: (root: string, commit: CommitInfo, file: CommitFileChange) => void; onError: (message: string) => void }) {
  const [refreshNonce, setRefreshNonce] = useState(0);
  const entries = useRepositoryEntries(repoPaths, refreshNonce);
  const repositories = readyRepositories(entries);
  const loading = entries.some((entry) => entry.info === undefined);

  return <div className="tool-view git-changes-view">
    <header className="tool-header"><div><h1>Git Changes</h1><p>{repositories.length > 0 ? `${repositories.length} ${repositories.length === 1 ? "repository" : "repositories"}` : loading ? "Loading repositories…" : repoPaths.length ? "Searching opened folders for Git repositories" : "Review your working trees"}</p></div><button className="icon-button refresh-button" aria-label="Refresh repositories and changes" onClick={() => setRefreshNonce((value) => value + 1)} type="button">↻</button></header>
    {repositories.length === 0 && !loading ? <div className="empty-repository"><div className="empty-icon">⌂</div><h2>{repoPaths.length ? "No Git repository found" : "No repository opened"}</h2><p>{repoPaths.length ? "Add a folder that belongs to a Git repository to view its changes." : "Open a folder to view its changes."}</p><button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button></div> : <div className="git-repository-list" aria-label="Git repositories">
      {visibleRepositoryEntries(entries).map((entry) => entry.info
        ? <GitRepositoryChanges key={repositoryKey(entry.info.root)} repoInfo={entry.info} refreshNonce={refreshNonce} onBranchChanged={() => setRefreshNonce((value) => value + 1)} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} onOpenCommitFile={onOpenCommitFile} onError={onError} />
        : <PendingRepositoryCard key={"pending:" + entry.path} path={entry.path} />)}
    </div>}
    <div className="panel-footnote"><span className="read-only-mark">◇</span> Stage, unstage, discard, and commit changes</div>
  </div>;
}

/** What the discard confirmation names: one file (old single-file command) or a folder / all changes (batched command). */
type DiscardTarget = { label: string; paths: string[]; single: boolean };

function GitRepositoryChanges({ repoInfo, refreshNonce, onBranchChanged, onOpenDiff, onOpenFile, onOpenCommitFile, onError }: { repoInfo: RepositoryInfo; refreshNonce: number; onBranchChanged: () => void; onOpenDiff: (root: string, change: FileChange, staged: boolean) => void; onOpenFile: (root: string, relativePath: string) => void; onOpenCommitFile: (root: string, commit: CommitInfo, file: CommitFileChange) => void; onError: (message: string) => void }) {
  const repoPath = repoInfo.root;
  const [changes, setChanges] = useState<FileChange[]>([]);
  const [commitMessage, setCommitMessage] = useState("");
  const [fileAction, setFileAction] = useState<{ path: string; action: string } | null>(null);
  const [discardTarget, setDiscardTarget] = useState<DiscardTarget | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const expansionKey = repoExpansionKey(repoPath);
  const [expanded, setExpanded] = useState(() => !readCollapsedRepos().has(expansionKey));
  const [syncNonce, setSyncNonce] = useState(0);
  const [changeView, setChangeView] = useState<"list" | "tree">(() => {
    try { return localStorage.getItem("yerminal.git-change-view") === "tree" ? "tree" : "list"; } catch { return "list"; }
  });
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [aheadCount, setAheadCount] = useState(0);
  const [branchCreateRequest, setBranchCreateRequest] = useState(0);
  /** False until this repository's own status has come back (success or failure): its card shows a loading line until then. */
  const [statusLoaded, setStatusLoaded] = useState(false);
  /** The reason git_status failed, or null. A failed read shows an error line and a retry instead of counts. */
  const [statusError, setStatusError] = useState<string | null>(null);
  const stagedChanges = changes.filter((change) => change.staged);
  const unstagedChanges = changes.filter((change) => change.unstaged);
  const conflictedPaths = changes.filter((change) => change.kind === "conflicted").map((change) => change.path);

  /** Last applied branch/state; the remote, outgoing and history reads re-run only when it changes (or a commit forces it). */
  const headSignatureRef = useRef<string | null>(null);
  /** Set by a commit: its dependents re-read even when the branch is unchanged. */
  const forceDependentsRef = useRef(false);
  // A branch or ref change re-reads only this repository, not every card through the parent's refreshNonce.
  // The live value lives in a ref too, so the status and the branch read can finish in either order without
  // one of them comparing against a stale branch.
  const [liveInfo, setLiveInfo] = useState<RepositoryInfo | null>(null);
  const liveRef = useRef<RepositoryInfo | null>(null);
  const propInfoRef = useRef(repoInfo);
  propInfoRef.current = repoInfo;
  /** Counts branch reads; a read that started before a repo change, a parent re-read, or unmount is stale. */
  const branchReadSeqRef = useRef(0);
  useEffect(() => { liveRef.current = null; setLiveInfo(null); branchReadSeqRef.current++; }, [repoInfo.branch, repoInfo.state]);
  useEffect(() => () => { branchReadSeqRef.current++; }, [repoPath]);
  const current = liveInfo ?? repoInfo;
  /**
   * Bumps the remote, outgoing, and history reads once per distinct branch/state. A branch or ref event passes
   * force: a commit moves the branch tip without changing its name, so its dependents must re-read even then.
   * Either read may call this, in any order, and a second call with the same state does nothing.
   */
  const syncDependents = useCallback((info: RepositoryInfo, force = false) => {
    const signature = `${info.branch}\u0000${info.state}`;
    if (!force && signature === headSignatureRef.current) return;
    headSignatureRef.current = signature;
    setSyncNonce((value) => value + 1);
  }, []);
  const refreshOwnBranch = useCallback(() => {
    const sequence = ++branchReadSeqRef.current;
    void invoke<RepositoryInfo>("git_repository_info", { path: repoPath })
      .then((info) => {
        // Only the latest branch read may write; an older read that resolves last is dropped.
        if (sequence !== branchReadSeqRef.current || !info?.root) return;
        liveRef.current = info;
        setLiveInfo(info);
        syncDependents(info, true);
      })
      .catch(() => {});
  }, [repoPath, syncDependents]);
  const applyStatus = useCallback((next: FileChange[]) => {
    setChanges(next);
    setStatusError(null);
    setStatusLoaded(true);
    if (forceDependentsRef.current) {
      forceDependentsRef.current = false;
      headSignatureRef.current = null;
    }
    syncDependents(liveRef.current ?? propInfoRef.current);
  }, [syncDependents]);
  const failStatus = useCallback((message: string, kind: StatusFailKind) => {
    setChanges([]);
    setStatusError(message);
    // Timeouts and busy reads stay inline (error line and Try again); only other rejections also toast.
    if (kind === "error") onError(message);
    setStatusLoaded(true);
  }, [onError]);
  // Watcher, focus, and action triggers all go through one scheduler per repository (at most one git_status in flight).
  const { requestNow: refresh } = useGitStatusRefresh<FileChange[]>({
    repoPath,
    read: () => invoke<FileChange[]>("git_status", { path: repoPath }),
    apply: applyStatus,
    fail: failStatus,
    onHeadChanged: refreshOwnBranch,
  });

  const runFileAction = async (action: "stage" | "unstage", filePath: string) => {
    if (!repoPath || !repoInfo || fileAction) return;
    const command = action === "stage" ? "git_stage_file" : "git_unstage_file";
    setFileAction({ path: filePath, action });
    try {
      await invoke<void>(command, { path: repoPath, filePath });
      await refresh();
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
    }
  };

  const runFolderAction = async (action: "stage" | "unstage", filePaths: string[]) => {
    if (!repoPath || !repoInfo || fileAction || filePaths.length === 0) return;
    const command = action === "stage" ? "git_stage_file" : "git_unstage_file";
    setFileAction({ path: "*", action });
    try {
      for (const filePath of filePaths) await invoke<void>(command, { path: repoPath, filePath });
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
      await refresh();
    }
  };

  /** Discards unstaged worktree changes for the target; the single-file row keeps its old command. */
  const runDiscard = async (target: DiscardTarget) => {
    if (!repoPath || !repoInfo || fileAction || target.paths.length === 0) return;
    setFileAction({ path: target.single ? target.paths[0] : "*", action: "discard" });
    try {
      if (target.single) await invoke<void>("git_discard_worktree_file", { path: repoPath, filePath: target.paths[0] });
      else await invoke<void>("git_discard_worktree_files", { path: repoPath, filePaths: target.paths });
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
      await refresh();
    }
  };

  const chooseChangeView = (view: "list" | "tree") => {
    setChangeView(view);
    try { localStorage.setItem("yerminal.git-change-view", view); } catch { /* preference only */ }
  };
  const toggleDir = (key: string) => setCollapsedDirs((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const commitStaged = async () => {
    if (!repoPath || !repoInfo || stagedChanges.length === 0 || !commitMessage.trim() || isCommitting) return;
    setIsCommitting(true);
    try {
      const commitId = await invoke<string>("git_commit_staged", { path: repoPath, message: commitMessage });
      setCommitMessage("");
      forceDependentsRef.current = true;
      await refresh();
      onError(`Created commit ${commitId.slice(0, 7)}`);
    } catch (reason) {
      onError(String(reason));
    } finally {
      setIsCommitting(false);
    }
  };

  useEffect(() => { void refresh(); }, [refresh, refreshNonce]);
  useEffect(() => { setCommitMessage(""); setDiscardTarget(null); }, [repoPath]);

  const renderChangeRow = (change: FileChange, staged: boolean, depth = -1) => <div className="change-row" key={`${staged ? "staged" : "unstaged"}:${change.path}`}>
    <button className="change-main-row" onClick={() => onOpenDiff(repoInfo.root, change, staged)} type="button" title={change.path} style={depth >= 0 ? { paddingLeft: 13 + depth * 12 } : undefined}>
      <span className={`change-kind ${change.kind}`}>{change.kind === "modified" ? "M" : change.kind === "deleted" ? "D" : change.kind === "untracked" ? "?" : change.kind === "renamed" ? "R" : "A"}</span>
      <span className="change-path" title={change.path}>{depth >= 0 ? baseName(change.path) : change.path}</span>
      {staged && <span className="change-badge">S</span>}
      {!staged && <span className="change-badge unstaged">U</span>}
    </button>
    <div className="change-row-actions">
      <button className={`change-action ${staged ? "unstage" : "stage"}`} aria-label={`${staged ? "Unstage" : "Stage"} ${change.path}`} title={`${staged ? "Unstage" : "Stage"} change`} disabled={Boolean(fileAction)} onClick={() => void runFileAction(staged ? "unstage" : "stage", change.path)} type="button">
        <span aria-hidden="true">{fileAction?.path === change.path && fileAction.action === (staged ? "unstage" : "stage") ? "…" : staged ? "−" : "+"}</span>
      </button>
      {!staged && <button className="change-action discard" aria-label={`Discard working tree changes to ${change.path}`} title="Discard working tree changes" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: change.path, paths: [change.path], single: true })} type="button"><span aria-hidden="true">↶</span></button>}
    </div>
  </div>;

  const renderTree = (nodes: ChangeTreeNode<FileChange>[], staged: boolean, depth: number): React.ReactNode => nodes.map((node) => {
    if (node.kind === "file") return renderChangeRow(node.change, staged, depth);
    const key = `${staged ? "s" : "u"}:${node.path}`;
    const open = !collapsedDirs.has(key);
    const verb = staged ? "Unstage" : "Stage";
    return <div className="change-dir" key={key}>
      <div className="change-dir-row" style={{ paddingLeft: 8 + depth * 12 }}>
        <button className="change-dir-toggle" type="button" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} folder ${node.path}`} title={node.path} onClick={() => toggleDir(key)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
          <span className="change-dir-name">{node.name}</span>
          <span className="change-dir-count">{node.files.length}</span>
        </button>
        <div className="change-dir-actions">
          <button className={`change-action ${staged ? "unstage" : "stage"}`} type="button" aria-label={`${verb} all changes in ${node.path}`} title={`${verb} all changes in this folder`} disabled={Boolean(fileAction)} onClick={() => void runFolderAction(staged ? "unstage" : "stage", node.files.map((file) => file.path))}><span aria-hidden="true">{staged ? "−" : "+"}</span></button>
          {!staged && <button className="change-action discard" type="button" aria-label={`Discard all changes in ${node.path}`} title="Discard all changes in this folder" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: node.path, paths: node.files.map((file) => file.path), single: false })}><span aria-hidden="true">↶</span></button>}
        </div>
      </div>
      {open && renderTree(node.children, staged, depth + 1)}
    </div>;
  });
  const renderChangeGroup = (items: FileChange[], staged: boolean) => changeView === "tree" ? renderTree(buildChangeTree(items), staged, 0) : items.map((change) => renderChangeRow(change, staged));

  const repoName = repoInfo.root.split(/[\\/]/).filter(Boolean).pop() ?? repoInfo.root;
  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    writeCollapsedRepos(setRepoExpanded(readCollapsedRepos(), expansionKey, next));
  };

  return <section className={`git-repository-section${expanded ? " is-expanded" : ""}`}>
    <header className="git-repository-heading">
      <button className="git-repository-toggle" aria-expanded={expanded} onClick={toggleExpanded} type="button" title={repoInfo.root}>
        <span className="git-repository-chevron" aria-hidden="true"><ChevronGlyph open={expanded} /></span>
        <span className="git-repository-name"><strong>{repoName}</strong></span>
        {statusLoaded && !statusError && <span className="git-repository-counts">{stagedChanges.length} staged · {unstagedChanges.length} changes{aheadCount > 0 ? ` · ↑${aheadCount}` : ""}</span>}
      </button>
    </header>
    <div className="git-repository-body" hidden={!expanded}>
      <div className="git-action-row">
        <div className="git-repository-branch-row"><span className="git-action-label">Branch</span><BranchPicker repoPath={repoPath} currentBranch={current.branch} onChanged={onBranchChanged} onError={onError} createRequest={branchCreateRequest} showCreate={false} /></div>
        <SyncBar repoPath={repoPath} refreshKey={syncNonce + refreshNonce} onChanged={onBranchChanged} onError={onError} onAheadChange={setAheadCount} onNewBranch={() => setBranchCreateRequest((value) => value + 1)} onRefresh={onBranchChanged} view={changeView} onViewChange={chooseChangeView} />
      </div>
      {!statusLoaded && <LoadingState label="Loading changes…" centered />}
      {statusError && <div className="git-status-error" role="alert" title={statusError}>
        <span>Could not read changes</span>
        <button type="button" onClick={() => void refresh()}>Try again</button>
      </div>}
      {statusLoaded && stagedChanges.length > 0 && <section className="git-commit-box" aria-label="Commit staged changes">
        <textarea aria-label="Commit message" placeholder="Message (required)" rows={2} maxLength={65536} value={commitMessage} onChange={(event) => setCommitMessage(event.currentTarget.value)} />
        <button className="git-commit-button" onClick={() => void commitStaged()} disabled={isCommitting || Boolean(fileAction) || stagedChanges.length === 0 || !commitMessage.trim()} type="button"><span aria-hidden="true">✓</span><span className="git-commit-label">{isCommitting ? "Committing…" : "Commit staged"}</span><small>{stagedChanges.length}</small></button>
      </section>}
      {statusLoaded && stagedChanges.length === 0 && changes.length > 0 && <div className="git-commit-min">Stage a change to commit</div>}
      {statusLoaded && <MergeConflicts repoPath={repoPath} merging={current.state === "merge in progress"} conflicts={conflictedPaths} onChanged={onBranchChanged} onError={onError} onOpenFile={(relativePath) => onOpenFile(repoInfo.root, relativePath)} />}
      <div className="git-cards">
        {statusLoaded && stagedChanges.length > 0 && <GitCard label="Staged changes" title="Staged Changes" count={stagedChanges.length} action={<button className="change-action unstage" type="button" aria-label="Unstage all changes" title="Unstage all changes" disabled={Boolean(fileAction)} onClick={() => void runFolderAction("unstage", stagedChanges.map((change) => change.path))}><span aria-hidden="true">−</span></button>}>{renderChangeGroup(stagedChanges, true)}</GitCard>}
        {statusLoaded && unstagedChanges.length > 0 && <GitCard label="Changes" title="Changes" count={unstagedChanges.length} action={<><button className="change-action stage" type="button" aria-label="Stage all changes" title="Stage all changes" disabled={Boolean(fileAction)} onClick={() => void runFolderAction("stage", unstagedChanges.map((change) => change.path))}><span aria-hidden="true">+</span></button><button className="change-action discard" type="button" aria-label="Discard all changes" title="Discard all changes" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: "All changes", paths: unstagedChanges.map((change) => change.path), single: false })}><span aria-hidden="true">↶</span></button></>}>{renderChangeGroup(unstagedChanges, false)}</GitCard>}
        <OutgoingCommits repoPath={repoPath} refreshKey={syncNonce + refreshNonce} onError={onError} onOpenFile={(commit, file) => onOpenCommitFile(repoInfo.root, commit, file)} />
      </div>
      <HistorySection repoPath={repoPath} repoKey={expansionKey} branch={repoInfo.branch} refreshKey={syncNonce + refreshNonce} onError={onError} onOpenFile={(commit, file) => onOpenCommitFile(repoInfo.root, commit, file)} />
      {discardTarget && createPortal(
        <div className="git-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDiscardTarget(null); }}>
          <section className="git-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="discard-title" aria-describedby="discard-description">
            <div className="git-confirm-heading"><span aria-hidden="true">↶</span><div><h2 id="discard-title">Discard working tree changes?</h2><p id="discard-description">This permanently removes the unstaged version. Staged content is kept.</p></div></div>
            <code className="git-confirm-path" title={discardTarget.label}>{discardTarget.label}</code>
            {!discardTarget.single && <p className="git-confirm-count">{discardTarget.paths.length} {discardTarget.paths.length === 1 ? "file" : "files"}</p>}
            <footer><button type="button" onClick={() => setDiscardTarget(null)}>Cancel</button><button className="git-confirm-danger" type="button" disabled={Boolean(fileAction)} onClick={() => { const target = discardTarget; setDiscardTarget(null); void runDiscard(target); }}>Discard changes</button></footer>
          </section>
        </div>,
        document.body,
      )}
    </div>
  </section>;
}

type LayoutRect = { x: number; y: number; width: number; height: number };
type LayoutDividerInfo = { id: string; direction: "horizontal" | "vertical"; ratio: number; rect: LayoutRect };
type LayoutGeometry = { panes: Map<string, LayoutRect>; dividers: LayoutDividerInfo[] };
type TerminalWorkspaceLayoutProps = {
  layout: LayoutNode | null;
  focusedTerminalId: string | null;
  terminals: TerminalSession[];
  visibleTerminalIds: string[];
  workspaceId: string;
  onDockToTiledLayout: (sessionId: string, edge: TerminalDockEdge) => void;
  onModeState: (mode: TerminalLayoutMode, setMode: (mode: TerminalLayoutMode) => void) => void;
  activeTerminalId: string | null;
  onLinkHint?: (message: string) => void;
  onFocus: (sessionId: string) => void;
  onExit: (sessionId: string, options?: TerminalExitOptions) => void;
  onClose: (sessionId: string) => void;
  onMove: (sourceId: string, targetId: string) => void;
  onResize: (splitId: string, ratio: number) => void;
  groups: TerminalGroup[];
  activeGroupId: string;
  editingTerminalId: string | null;
  terminalNameDraft: string;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  onBeginRename: (terminal: TerminalSession) => void;
  onChangeRenameDraft: (value: string) => void;
  onSaveRename: () => void;
  onCancelRename: () => void;
  onMoveToGroup: (sessionId: string, groupId: string) => void;
  onSplit: (terminalId: string) => void;
  onShowAll: () => void;
};

function TerminalWorkspaceLayout({ layout, focusedTerminalId, terminals, visibleTerminalIds, workspaceId, onDockToTiledLayout, onModeState, activeTerminalId, onLinkHint, onFocus, onExit, onClose, onMove, onResize, groups, activeGroupId, editingTerminalId, terminalNameDraft, nameInputRef, onBeginRename, onChangeRenameDraft, onSaveRename, onCancelRename, onMoveToGroup, onSplit, onShowAll }: TerminalWorkspaceLayoutProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scrollportRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef(new Map<string, HTMLDivElement>());
  const paneDragRef = useRef<{ sourceId: string; pointerId: number; startX: number; startY: number; started: boolean } | null>(null);
  const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null);
  const [dropTargetPaneId, setDropTargetPaneId] = useState<string | null>(null);
  const floatingLayout = useFloatingTerminalLayout(workspaceId, visibleTerminalIds, onDockToTiledLayout);
  useEffect(() => onModeState(floatingLayout.mode, floatingLayout.setMode), [floatingLayout.mode, floatingLayout.setMode, onModeState]);
  const tiledAllTerminals = !focusedTerminalId && floatingLayout.mode === "tiled" && Boolean(layout);
  const minimumTiledWidth = layout ? getMinimumTerminalLayoutWidth(layout) : 0;
  const geometry = useMemo(() => {
    if (focusedTerminalId && visibleTerminalIds.includes(focusedTerminalId)) return { panes: new Map([[focusedTerminalId, { x: 0, y: 0, width: 100, height: 100 }]]), dividers: [] };
    if (floatingLayout.mode === "floating") {
      const panes = new Map<string, LayoutRect>();
      for (const terminalId of visibleTerminalIds) {
        const rect = floatingLayout.positions[terminalId];
        if (rect) panes.set(terminalId, rect);
      }
      return { panes, dividers: [] };
    }
    if (layout) return getLayoutGeometry(layout);
    const panes = new Map<string, LayoutRect>();
    if (activeTerminalId) panes.set(activeTerminalId, { x: 0, y: 0, width: 100, height: 100 });
    return { panes, dividers: [] };
  }, [activeTerminalId, focusedTerminalId, floatingLayout.mode, floatingLayout.positions, layout, visibleTerminalIds.join("\u0000")]);

  const activePaneVisible = Boolean(activeTerminalId && geometry.panes.has(activeTerminalId));

  useEffect(() => {
    const scrollport = scrollportRef.current;
    if (!scrollport || !tiledAllTerminals || !activeTerminalId || !activePaneVisible) return;

    const revealActivePane = () => {
      const pane = paneRefs.current.get(activeTerminalId);
      if (!pane) return;
      const viewport = scrollport.getBoundingClientRect();
      const bounds = pane.getBoundingClientRect();
      if (bounds.left < viewport.left) {
        scrollport.scrollBy({ left: bounds.left - viewport.left, behavior: "smooth" });
      } else if (bounds.right > viewport.right) {
        scrollport.scrollBy({ left: bounds.right - viewport.right, behavior: "smooth" });
      }
    };

    const frameId = window.requestAnimationFrame(revealActivePane);
    const observer = new ResizeObserver(() => window.requestAnimationFrame(revealActivePane));
    observer.observe(scrollport);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [activeTerminalId, activePaneVisible, tiledAllTerminals]);

  const findPaneAtPoint = (clientX: number, clientY: number, sourceId: string) => {
    for (const [paneId, pane] of paneRefs.current) {
      if (paneId === sourceId || !geometry.panes.has(paneId)) continue;
      const bounds = pane.getBoundingClientRect();
      if (clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom) return paneId;
    }
    return null;
  };

  const finishPaneDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = paneDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const targetId = drag.started ? findPaneAtPoint(event.clientX, event.clientY, drag.sourceId) : null;
    paneDragRef.current = null;
    setDraggingPaneId(null);
    setDropTargetPaneId(null);
    if (drag.started && targetId) onMove(drag.sourceId, targetId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const [paneMenu, setPaneMenu] = useState<PointerMenuTarget | null>(null);
  const closePaneMenu = useCallback(() => setPaneMenu(null), []);
  const openPaneMenu = (terminal: TerminalSession, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setPaneMenu({
      x: event.clientX,
      y: event.clientY,
      label: `${terminal.name} actions`,
      items: terminalMenuItems(groups.filter((group) => group.id !== activeGroupId), {
        onRename: () => onBeginRename(terminal),
        onMove: (groupId) => onMoveToGroup(terminal.id, groupId),
        onSplit: () => onSplit(terminal.id),
        onClose: () => onClose(terminal.id),
      }),
    });
  };

  return <div className={`terminal-layout-scrollport${tiledAllTerminals ? " is-tiled" : ""}`} ref={scrollportRef}>
  <PointerMenu target={paneMenu} onClose={closePaneMenu} />
  <div className={`terminal-layout-surface ${floatingLayout.mode === "floating" ? "floating-terminal-canvas" : ""}${tiledAllTerminals ? " tiled-scroll-canvas" : ""}`} style={tiledAllTerminals ? { "--terminal-layout-min-width": `${minimumTiledWidth}px` } as CSSProperties : undefined} ref={(element) => { surfaceRef.current = element; floatingLayout.surfaceRef.current = element; }} data-mode={floatingLayout.mode} data-pane-dragging={draggingPaneId || floatingLayout.draggingSessionId ? "true" : undefined}>
    {terminals.map((terminal) => {
      const rect = geometry.panes.get(terminal.id);
      const isFloating = !focusedTerminalId && floatingLayout.mode === "floating" && visibleTerminalIds.includes(terminal.id);
      const isSingleTerminal = focusedTerminalId === terminal.id || (!layout && floatingLayout.mode === "tiled" && visibleTerminalIds.length === 1 && visibleTerminalIds[0] === terminal.id);
      const hasPaneHeader = Boolean(rect && (isFloating || floatingLayout.mode === "tiled"));
      const style: CSSProperties = rect
        ? { left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%` }
        : { display: "none" };
      return <div
        key={terminal.id}
        className={`terminal-pane-frame ${rect && layout ? "layout-pane" : ""} ${isSingleTerminal ? "single-terminal-pane" : ""} ${isFloating ? "floating-terminal-window" : ""} ${!isFloating && floatingLayout.mode === "tiled" ? "tiled-pane" : ""}`}
        style={style}
        ref={(element) => {
          if (element) paneRefs.current.set(terminal.id, element);
          else paneRefs.current.delete(terminal.id);
        }}
        data-terminal-id={terminal.id}
        data-active={terminal.id === activeTerminalId ? "true" : undefined}
        onContextMenu={(event) => openPaneMenu(terminal, event)}
        data-drag-over={dropTargetPaneId === terminal.id ? "true" : undefined}
        data-drag-source={draggingPaneId === terminal.id ? "true" : undefined}
        data-dragging={floatingLayout.draggingSessionId === terminal.id ? "true" : undefined}
        data-resizing={floatingLayout.resizingSessionId === terminal.id ? "true" : undefined}
      >
      {isFloating && (["left", "right", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"] as const).map((direction) => <div
          key={direction}
        className={`floating-terminal-resize-handle ${direction.includes("-") ? "corner" : "edge"} ${direction}`}
          role="separator"
          tabIndex={0}
        aria-orientation={direction === "left" || direction === "right" ? "vertical" : direction === "top" || direction === "bottom" ? "horizontal" : undefined}
          aria-label={`Resize ${terminal.name} ${direction}`}
          aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
          title="Drag to resize · Alt+Shift+Arrow to adjust while focused"
          onFocus={() => onFocus(terminal.id)}
          onKeyDown={(event) => {
            if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
            if (floatingLayout.nudgeResize(terminal.id, direction, event.key)) {
              event.preventDefault();
              event.stopPropagation();
              onFocus(terminal.id);
            }
          }}
          onPointerDown={(event) => { onFocus(terminal.id); floatingLayout.startResize(terminal.id, direction, event); }}
          onPointerMove={(event) => floatingLayout.moveResize(terminal.id, event)}
          onPointerUp={(event) => floatingLayout.endResize(terminal.id, event)}
          onPointerCancel={(event) => floatingLayout.cancelResize(terminal.id, event)}
        />)}
        <div className="pane-box">
        {hasPaneHeader && <header
          className={`terminal-pane-header ${isSingleTerminal ? "single-terminal-pane-header" : ""}`}
          onPointerDown={isFloating ? (event) => {
            if (event.button !== 0) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle), .floating-terminal-resize-handle")) return;
            onFocus(terminal.id);
            floatingLayout.startDrag(terminal.id, event);
          } : undefined}
          onPointerMove={isFloating ? (event) => floatingLayout.moveDrag(terminal.id, event) : undefined}
          onPointerUp={isFloating ? (event) => floatingLayout.endDrag(terminal.id, event) : undefined}
          onPointerCancel={isFloating ? (event) => floatingLayout.cancelDrag(terminal.id, event) : undefined}
          onMouseDown={(event) => {
            if (!isFloating || visibleTerminalIds.length <= 1 || event.button !== 1) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle)")) return;
            event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (!isFloating || visibleTerminalIds.length <= 1 || event.button !== 1) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle)")) return;
            event.preventDefault();
            event.stopPropagation();
            onClose(terminal.id);
          }}
        >
          {((layout && !focusedTerminalId) || isFloating) && <button
            className={`pane-drag-handle ${isFloating ? "floating-terminal-window-handle" : ""}`}
            type="button"
            aria-label={isFloating ? `Move ${terminal.name} around the free terminal canvas` : `Drag ${terminal.name} to swap pane positions`}
            title={isFloating ? "Drag this terminal freely; drop near an edge to return to the split layout" : "Drag onto another pane to swap positions"}
            onMouseDown={() => onFocus(terminal.id)}
            onPointerDown={(event) => {
              if (isFloating) {
                if (event.button !== 0) return;
                onFocus(terminal.id);
                return;
              }
              if (event.button !== 0 || !layout) return;
              event.preventDefault();
              onFocus(terminal.id);
              paneDragRef.current = { sourceId: terminal.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (isFloating) return;
              const drag = paneDragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              if (!drag.started && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
              drag.started = true;
              setDraggingPaneId(drag.sourceId);
              setDropTargetPaneId(findPaneAtPoint(event.clientX, event.clientY, drag.sourceId));
            }}
            onPointerUp={(event) => { if (!isFloating) finishPaneDrag(event); }}
            onPointerCancel={(event) => {
              if (isFloating) return;
              if (paneDragRef.current?.pointerId !== event.pointerId) return;
              paneDragRef.current = null;
              setDraggingPaneId(null);
              setDropTargetPaneId(null);
            }}
          >⠿</button>}
          <span className={`pane-dot${terminal.id === activeTerminalId ? " on" : ""}`} aria-hidden="true" />
          {editingTerminalId === terminal.id ? <PaneRenameInput terminalName={terminal.name} value={terminalNameDraft} inputRef={nameInputRef} onChange={onChangeRenameDraft} onSave={onSaveRename} onCancel={onCancelRename} />
            : <span className="terminal-pane-title" title={terminal.name} onDoubleClick={() => onBeginRename(terminal)}>{terminal.name}</span>}
          {terminal.workingDirectory && <span className="pane-cwd" title={terminal.workingDirectory}>{terminal.workingDirectory.split(/[\\/]/).filter(Boolean).pop()}</span>}
          <span className="pane-spacer" />
          {focusedTerminalId === terminal.id && <button className="pane-icon-button pane-show-all" type="button" aria-label="Show all terminals" title="Show all terminals" onClick={onShowAll}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg></button>}
          <TerminalPaneMenu terminalName={terminal.name} moveTargets={groups.filter((group) => group.id !== activeGroupId).map((group) => ({ id: group.id, name: group.name }))} onRename={() => onBeginRename(terminal)} onMove={(groupId) => onMoveToGroup(terminal.id, groupId)} onSplit={() => onSplit(terminal.id)} onClose={() => onClose(terminal.id)} />
          <button className="pane-icon-button pane-close" type="button" aria-label={"Close " + terminal.name} title="Close terminal" onClick={() => onClose(terminal.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </header>}
        <div className="terminal-pane-body">
          <Suspense key={terminal.id} fallback={<div className="terminal-placeholder">Loading terminal…</div>}>
            <TerminalPane sessionId={terminal.id} shell={terminal.shell} profileId={terminal.profileId} workingDirectory={terminal.workingDirectory} active={terminal.id === activeTerminalId} visible={Boolean(rect)} onLinkHint={onLinkHint} onFocus={onFocus} onExit={onExit} />
          </Suspense>
        </div>
        </div>
      </div>;
    })}
    {!focusedTerminalId && floatingLayout.mode === "floating" && <FloatingTerminalDockGuides activeEdge={floatingLayout.dockTarget} />}
    {floatingLayout.mode === "tiled" && geometry.dividers.map((divider) => <LayoutDivider key={divider.id} divider={divider} surfaceRef={surfaceRef} onResize={onResize} />)}
  </div>
  </div>;
}

function LayoutDivider({ divider, surfaceRef, onResize }: { divider: LayoutDividerInfo; surfaceRef: React.RefObject<HTMLDivElement | null>; onResize: (splitId: string, ratio: number) => void }) {
  const style: CSSProperties = divider.direction === "horizontal"
    ? { left: `calc(${divider.rect.x + divider.rect.width * divider.ratio}% - 3px)`, top: `${divider.rect.y}%`, width: 6, height: `${divider.rect.height}%` }
    : { left: `${divider.rect.x}%`, top: `calc(${divider.rect.y + divider.rect.height * divider.ratio}% - 3px)`, width: `${divider.rect.width}%`, height: 6 };

  const updateRatio = (event: React.PointerEvent<HTMLDivElement>) => {
    const surface = surfaceRef.current;
    if (!surface || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = surface.getBoundingClientRect();
    const ratio = divider.direction === "horizontal"
      ? ((event.clientX - bounds.left) / bounds.width * 100 - divider.rect.x) / divider.rect.width
      : ((event.clientY - bounds.top) / bounds.height * 100 - divider.rect.y) / divider.rect.height;
    onResize(divider.id, Math.max(0.15, Math.min(0.85, ratio)));
  };

  return <div
    className={`layout-divider ${divider.direction}`}
    style={style}
    role="separator"
    aria-orientation={divider.direction === "horizontal" ? "vertical" : "horizontal"}
    aria-label="Resize terminal panes"
    onPointerDown={(event) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      updateRatio(event);
    }}
    onPointerMove={updateRatio}
    onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
    onPointerCancel={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
  />;
}
function buildTerminalLayout(sessionIds: string[]): LayoutNode {
  if (sessionIds.length === 0) throw new Error("A terminal layout requires at least one session.");
  if (sessionIds.length === 1) return { type: "terminal", sessionId: sessionIds[0] };
  const count = sessionIds.length;
  return {
    type: "split",
    id: crypto.randomUUID(),
    direction: "horizontal",
    ratio: 1 / count,
    children: [{ type: "terminal", sessionId: sessionIds[0] }, buildTerminalLayout(sessionIds.slice(1))],
  };
}
function terminalViewKey(workspaceId: string, groupId: string): string {
  return `${workspaceId}/${groupId}`;
}

function terminalMenuItems(moveTargets: TerminalGroup[], actions: { onRename: () => void; onMove: (groupId: string) => void; onSplit?: () => void; onClose: () => void }): PointerMenuItem[] {
  const items: PointerMenuItem[] = [{ label: "Rename", onSelect: actions.onRename }];
  moveTargets.forEach((group, index) => items.push({ label: `Move to ${group.name}`, onSelect: () => actions.onMove(group.id), separatorBefore: index === 0 }));
  if (actions.onSplit) items.push({ label: "Split right", onSelect: actions.onSplit, separatorBefore: moveTargets.length === 0 });
  items.push({ label: "Close", onSelect: actions.onClose, separatorBefore: true });
  return items;
}

function splitTerminal(node: LayoutNode, sessionId: string, newSessionId: string, direction: "horizontal" | "vertical"): LayoutNode {
  if (node.type === "terminal") {
    if (node.sessionId !== sessionId) return node;
    return { type: "split", id: crypto.randomUUID(), direction, ratio: 0.5, children: [node, { type: "terminal", sessionId: newSessionId }] };
  }
  return {
    ...node,
    children: [
      splitTerminal(node.children[0], sessionId, newSessionId, direction),
      splitTerminal(node.children[1], sessionId, newSessionId, direction),
    ],
  };
}

function removeTerminal(node: LayoutNode, sessionId: string): LayoutNode | null {
  if (node.type === "terminal") return node.sessionId === sessionId ? null : node;
  const first = removeTerminal(node.children[0], sessionId);
  const second = removeTerminal(node.children[1], sessionId);
  if (!first) return second;
  if (!second) return first;
  return { ...node, children: [first, second] };
}

function swapTerminalPositions(node: LayoutNode, sourceId: string, targetId: string): LayoutNode {
  if (node.type === "terminal") {
    if (node.sessionId === sourceId) return { ...node, sessionId: targetId };
    if (node.sessionId === targetId) return { ...node, sessionId: sourceId };
    return node;
  }
  return { ...node, children: [swapTerminalPositions(node.children[0], sourceId, targetId), swapTerminalPositions(node.children[1], sourceId, targetId)] };
}

function updateSplitRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === "terminal") return node;
  if (node.id === splitId) return { ...node, ratio };
  return { ...node, children: [updateSplitRatio(node.children[0], splitId, ratio), updateSplitRatio(node.children[1], splitId, ratio)] };
}

const MIN_TILED_TERMINAL_WIDTH = 280;
function getMinimumTerminalLayoutWidth(node: LayoutNode): number {
  if (node.type === "terminal") return MIN_TILED_TERMINAL_WIDTH;
  const firstWidth = getMinimumTerminalLayoutWidth(node.children[0]);
  const secondWidth = getMinimumTerminalLayoutWidth(node.children[1]);
  if (node.direction === "vertical") return Math.max(firstWidth, secondWidth);
  const ratio = Math.max(0.01, Math.min(0.99, node.ratio));
  return Math.max(firstWidth / ratio, secondWidth / (1 - ratio));
}

function getLayoutGeometry(root: LayoutNode): LayoutGeometry {
  const panes = new Map<string, LayoutRect>();
  const dividers: LayoutDividerInfo[] = [];
  const visit = (node: LayoutNode, rect: LayoutRect) => {
    if (node.type === "terminal") {
      panes.set(node.sessionId, rect);
      return;
    }
    dividers.push({ id: node.id, direction: node.direction, ratio: node.ratio, rect });
    if (node.direction === "horizontal") {
      const firstWidth = rect.width * node.ratio;
      visit(node.children[0], { ...rect, width: firstWidth });
      visit(node.children[1], { ...rect, x: rect.x + firstWidth, width: rect.width - firstWidth });
    } else {
      const firstHeight = rect.height * node.ratio;
      visit(node.children[0], { ...rect, height: firstHeight });
      visit(node.children[1], { ...rect, y: rect.y + firstHeight, height: rect.height - firstHeight });
    }
  };
  visit(root, { x: 0, y: 0, width: 100, height: 100 });
  return { panes, dividers };
}
export default App;
