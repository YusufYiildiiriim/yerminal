import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { joinRepoPath } from "./features/git/gitPaths";
import { GitGraphPanel } from "./features/git/GitGraphPanel";
import { GitChanges } from "./features/git/GitChanges";
import { TerminalResourceGraph } from "./features/terminal/TerminalResourceGraph";
import { AppPanelDock } from "./features/app-panel/AppPanelDock";
import { CloseAppsDialog } from "./features/app-panel/CloseAppsDialog";
import { choiceOutcome, hostedAppCount, planWindowClose, type CloseChoice } from "./features/app-panel/closeApps";
import "./features/app-panel/app-panel.css";
import { readDockPrefs, writeDockPrefs } from "./features/app-panel/dockPrefs";
import { CodeWorkspace } from "./features/editor/CodeWorkspace";
import { QuickOpenDialog, type QuickOpenFile } from "./features/editor/QuickOpenDialog";
import { type TerminalLayoutMode } from "./features/terminal/floatingTerminalLayout";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { SettingsDialog, type SectionId } from "./features/settings/SettingsDialog";
import { DEFAULT_TERMINAL_SCROLLBACK } from "./features/terminal/terminalScrollback";
import { normalizeTerminalGpuRendering } from "./features/terminal/terminalGpuRendering";
import { ReleaseNotesDialog } from "./features/releaseNotes/ReleaseNotesDialog";
import { CURRENT_VERSION } from "./features/releaseNotes/releaseNotes";
import { useAppSettings } from "./features/settings/useAppSettings";
import { WorkspaceViewLayout } from "./features/workspace/WorkspaceViewLayout";
import { WorkspacePanel } from "./features/workspace/WorkspacePanel";
import { PrimaryToolSwitch } from "./features/workspace/PrimaryToolSwitch";
import { tools, TOOL_GROUPS, type ToolId, type ToolGroupId } from "./features/workspace/toolDefinitions";
import { useToolPanel, SIDEBAR_POPUP_SELECTOR } from "./features/workspace/useToolPanel";
import { SIDEBAR_DEFAULT_PERCENT, SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, sidebarLimitPercent } from "./features/workspace/sidebarWidth";
import { WindowTitleBar } from "./shell/WindowTitleBar";
import { useToast } from "./shell/useToast";
import { ToastNotice } from "./shell/ToastNotice";
import { TerminalWorkspaceLayout } from "./features/terminal/TerminalWorkspaceLayout";
import { buildTerminalLayout, terminalViewKey } from "./features/terminal/terminalLayoutTree";
import type { TerminalSession } from "./features/terminal/terminalTypes";
import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "./styles/typography.css";
import { TerminalOpenDialog } from "./features/terminal/TerminalOpenDialog";
import "./styles/app.css";
import "./styles/themes.css";
import "./styles/workbench-ux.css";
import "./styles/git-ux.css";
import "./styles/shell-ux.css";
import "./styles/main-ux.css";
import { folderChoices, readRecentTerminalFolders } from "./features/terminal/terminalOpenTarget";
import { useTerminalWorkspaces } from "./features/terminal/useTerminalWorkspaces";
import { useTerminalSessions } from "./features/terminal/useTerminalSessions";
import { useWorkspaceFileActions } from "./features/workspace/useWorkspaceFileActions";
import { readTerminalWorkspaceState, updateActiveTerminalGroup, type TerminalWorkspaceState } from "./features/terminal/terminalWorkspaceState";
import { createEmptyEditorWorkspaceState, isEditorTabUnsaved, type EditorWorkspaceState } from "./features/editor/editorWorkspaceState";

import { useEditorFiles } from "./features/editor/useEditorFiles";
import { useEditorGroups } from "./features/editor/useEditorGroups";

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

function App() {
  const [activeTool, setActiveTool] = useState<ToolId>("terminal");
  const { toolPanelAutoHide, setToolPanelAutoHide, toolsPanelRef, toolsPanelCollapsed, setToolsPanelCollapsed, toolClickRef, sidebarPressEventRef, sidebarPointerRef, sidebarPercentRef, sidebarCollapsedRef, sidebarReadyRef, sidebarPxRef, shellBodyRef, workspaceWidthRef, workspaceWidth } = useToolPanel();
  const lastToolByGroupRef = useRef<Record<ToolGroupId, ToolId>>({ workspace: "terminal", git: "changes" });
  const [activeMainView, setActiveMainView] = useState<"code" | "terminals">("terminals");
  const [terminalLayoutMode, setTerminalLayoutMode] = useState<TerminalLayoutMode>("tiled");
  const [terminalViews, setTerminalViews] = useState<Record<string, string | null>>({});
  const [terminalWorkspaceState, setTerminalWorkspaceState] = useState<TerminalWorkspaceState>(() => readTerminalWorkspaceState());
  const [editorWorkspaces, setEditorWorkspaces] = useState<Record<string, EditorWorkspaceState>>({});
  const editorOperationIdsRef = useRef(new Map<string, number>());

  const [terminals, setTerminals] = useState<TerminalSession[]>([]);
  const terminalsRef = useRef(terminals);
  terminalsRef.current = terminals;
  const [editingTerminalId, setEditingTerminalId] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();
  const [workspaceFolderRefresh, setWorkspaceFolderRefresh] = useState<{ root: string; path: string; nonce: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [appPanelOpen, setAppPanelOpen] = useState(() => readDockPrefs().open);
  const setAppPanel = useCallback((next: boolean) => { setAppPanelOpen(next); writeDockPrefs({ open: next }); }, []);
  const [closePrompt, setClosePrompt] = useState<{ text: string; answer: (choice: CloseChoice) => void } | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] = useState<SectionId>("appearance");
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [terminalUsageOpen, setTerminalUsageOpen] = useState(false);

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [settings, setSettings] = useAppSettings();
  const floatingModeSetterRef = useRef<((mode: TerminalLayoutMode) => void) | null>(null);
  const {
    activeTerminalWorkspace, updateTerminalWorkspace, addTerminalGroup, chooseTerminalGroup, moveTerminalToGroup, closeTerminalGroup,
    dockTerminalToTiledLayout, renameTerminalGroup, focusTerminal, moveTerminal, resizeLayoutSplit, activateWorkspace, createWorkspace,
    renameWorkspace, deleteWorkspace, addWorkspaceFolders, activateWorkspaceFolder, removeWorkspaceFolder,
  } = useTerminalWorkspaces({ terminalWorkspaceState, setTerminalWorkspaceState, terminals, setTerminals, setEditingTerminalId, setTerminalViews, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, showToast, dismissToast });
  const {
    handleTerminalExit, terminalOpenPrompt, finishTerminalOpenPrompt, browseTerminalFolder, automaticTerminalName, startTerminal, lastTerminalGroupRef,
    closeTerminal, deleteTerminalGroup, splitActiveTerminal, addTerminalToGroup, addTerminalToWorkspace, addTerminalToActiveGroup,
    renameTerminalName, beginRenameTerminal, saveTerminalName, cancelTerminalRename, terminalNameDraft, setTerminalNameDraft, terminalNameInputRef,
  } = useTerminalSessions({ terminals, setTerminals, terminalsRef, terminalWorkspaceState, setTerminalWorkspaceState, updateTerminalWorkspace, activeTerminalWorkspace, setTerminalViews, editingTerminalId, setEditingTerminalId, closeTerminalGroup, settings, showToast, dismissToast });
  const { handleFolderContextAction } = useWorkspaceFileActions({ activeTerminalWorkspace, setWorkspaceFolderRefresh, showToast, startTerminal, setTerminalViews, lastTerminalGroupRef, setActiveMainView, removeWorkspaceFolder });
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
  const { editorLayoutMode, createEditorGroup, registerEditorLayoutControl, changeEditorLayoutMode, activateEditorGroup, moveEditorTab, closeEditorGroup, selectEditorTab } = useEditorGroups({ activeTerminalWorkspace, setEditorWorkspaces, setActiveMainView });
  const { openEditorFile, openCommitFileInEditor, updateEditorFileContent, saveEditorFile, closeEditorTab, editorWorkspacesRef } = useEditorFiles({ activeTerminalWorkspace, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, settings, repoPath, setActiveMainView, setActiveTool });

  const activeToolGroup = TOOL_GROUPS.find((group) => group.toolIds.includes(activeTool)) ?? TOOL_GROUPS[0];
  lastToolByGroupRef.current[activeToolGroup.id] = activeTool;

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

  const primaryToolSwitch = <PrimaryToolSwitch group={activeToolGroup} activeTool={activeTool} onToolClick={handleToolClick} />;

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
  // The webview's native menu (emoji, undo, ...) is a web artifact; the app draws its own menus.
  useEffect(() => {
    const block = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("contextmenu", block);
    return () => document.removeEventListener("contextmenu", block);
  }, []);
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
      {toast && <ToastNotice toast={toast} onDismiss={dismissToast} />}
    </main>
  );
}

export default App;