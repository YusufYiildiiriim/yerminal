import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { DiffVersions } from "./features/git/diffEditorModel";
import { classifyToast, type ToastKind } from "./toastKind";
import { joinRepoPath } from "./features/git/gitPaths";
import type { CommitFileChange, CommitInfo } from "./features/git/gitTypes";
import { GitGraphPanel } from "./features/git/GitGraphPanel";
import { GitChanges } from "./features/git/GitChanges";
import { TerminalResourceGraph } from "./features/terminal/TerminalResourceGraph";
import { AppPanelDock } from "./features/app-panel/AppPanelDock";
import { CloseAppsDialog } from "./features/app-panel/CloseAppsDialog";
import { choiceOutcome, hostedAppCount, planWindowClose, type CloseChoice } from "./features/app-panel/closeApps";
import "./features/app-panel/app-panel.css";
import { readDockPrefs, writeDockPrefs } from "./features/app-panel/dockPrefs";
import { CodeWorkspace, type EditorFileTab, type EditorGroupState } from "./features/editor/CodeWorkspace";
import { QuickOpenDialog, type QuickOpenFile } from "./features/editor/QuickOpenDialog";
import type { EditorLayoutMode } from "./features/editor/floatingEditorLayout";
import { type TerminalDockEdge, type TerminalLayoutMode } from "./features/terminal/floatingTerminalLayout";
import { ImperativePanelHandle, Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { clampFontSize, SettingsDialog, type AppSettings, type SectionId } from "./features/settings/SettingsDialog";
import { DEFAULT_TERMINAL_SCROLLBACK, normalizeTerminalScrollback } from "./features/terminal/terminalScrollback";
import { DEFAULT_TERMINAL_GPU_RENDERING, normalizeTerminalGpuRendering } from "./features/terminal/terminalGpuRendering";
import { ReleaseNotesDialog } from "./features/releaseNotes/ReleaseNotesDialog";
import { CURRENT_VERSION } from "./features/releaseNotes/releaseNotes";
import { applyInterfaceSize, normalizeInterfaceSize } from "./features/settings/interfaceSize";
import { WorkspaceViewLayout } from "./features/workspace/WorkspaceViewLayout";
import { WorkspacePanel } from "./features/workspace/WorkspacePanel";
import type { FolderContextMenuAction } from "./features/explorer/FolderContextMenu";
import { SIDEBAR_DEFAULT_PERCENT, SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, preservedSidebarPercent, sidebarLimitPercent, workspaceWidthPx } from "./features/workspace/sidebarWidth";
import { appendTerminalToLayout, closeTerminalGroup as closeTerminalGroupState, createInitialTerminalGroups, createTerminalGroup, moveTerminalBetweenGroups, openFolderInNewTerminal, removeTerminalFromGroups, renameTerminalGroup as renameTerminalGroupState, selectTerminalGroup as selectTerminalGroupState, type TerminalGroup } from "./features/terminal/terminalWorkspaceActions";
import { DEFAULT_LANGUAGES, normalizeEnabledLanguages } from "./features/editor/editorLanguages";
import { WindowTitleBar } from "./shell/WindowTitleBar";
import { TerminalWorkspaceLayout } from "./features/terminal/TerminalWorkspaceLayout";
import { buildTerminalLayout, removeTerminal, splitTerminal, swapTerminalPositions, terminalViewKey, updateSplitRatio } from "./features/terminal/terminalLayoutTree";
import type { LayoutNode, ShellKind, TerminalSession, TerminalWorkspace } from "./features/terminal/terminalTypes";
import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "./styles/typography.css";
import { TerminalOpenDialog } from "./features/terminal/TerminalOpenDialog";
import { applyTerminalGroupChoice, type TerminalGroupChoice, folderChoices, readRecentTerminalFolders, rememberTerminalFolder, resolveTerminalOpenDefaults, terminalOpenAsk, type TerminalOpenAsk, type TerminalOpenChoice } from "./features/terminal/terminalOpenTarget";
import { nextTerminalName, planRestore, readTerminalSessions, RESTORE_STAGGER_MS, SNAPSHOT_DEBOUNCE_MS, snapshotWorkspaceSessions, writeTerminalSessions, type PersistedTerminalSession, type PersistedTerminalSessions } from "./features/terminal/terminalSessionStore";
import type { TerminalExitOptions } from "./features/terminal/TerminalPane";
import "./styles/app.css";
import "./styles/themes.css";
import "./styles/workbench-ux.css";
import "./styles/git-ux.css";
import "./styles/shell-ux.css";
import "./styles/main-ux.css";



type ToolId = "terminal" | "explorer" | "changes" | "graph";
const WORKSPACE_FILE_PREVIEW_LIMIT = 1024 * 1024;
type EditorWorkspaceState = { tabs: EditorFileTab[]; groups: EditorGroupState[]; activeGroupId: string };
type EditorSnapshot = { shortId: string; message: string; changeKind: string; author: string; timestamp: number };
type EditorFileRequest = { id: string; root: string; path: string; name: string; size?: number; sourceCommitId?: string; sourceLabel?: string; snapshot?: EditorSnapshot; view?: "text" | "diff"; diffStaged?: boolean };
type PersistedWorkspace = { folders: string[]; activePath: string };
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

export default App;
