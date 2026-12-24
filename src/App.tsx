import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { joinRepoPath } from "./features/git/gitPaths";
import { GitGraphPanel } from "./features/git/GitGraphPanel";
import { GitChanges } from "./features/git/GitChanges";
import { AppPanelDock, type AppDragHandle } from "./features/app-panel/AppPanelDock";
import { isWindowsPlatform } from "./features/app-panel/platform";
import { RightActivityRail, type RailApp } from "./shell/RightActivityRail";
import { DesignPane } from "./features/design/DesignPane";
import { useDesign } from "./features/design/useDesign";
import { useWorkspaceApps } from "./features/app-panel/useWorkspaceApps";
import { useRepositoryEntries } from "./features/git/repositoryEntries";
import { LeftActivityRail } from "./shell/LeftActivityRail";
import { AgentUsageIndicator } from "./features/agent-usage/AgentUsageIndicator";
import { ClaudeStatusLineConsent } from "./features/agent-usage/ClaudeStatusLineConsent";
import { CloseAppsDialog } from "./features/app-panel/CloseAppsDialog";
import { ExternalChangeDialog } from "./features/settings/ExternalChangeDialog";
import { useExternalSettingsChange } from "./features/settings/useExternalSettingsChange";
import "./features/app-panel/app-panel.css";
import { readDockPrefs, writeDockPrefs } from "./features/app-panel/dockPrefs";
import { effectivePlacement } from "./features/app-panel/appPlacement";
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
import { WorkspaceFolderMenu } from "./features/workspace/WorkspaceFolderMenu";
import { WelcomeScreen } from "./features/workspace/WelcomeScreen";
import { OpenWorkspaceDialog } from "./features/workspace/OpenWorkspaceDialog";
import { WorkspaceNameDialog } from "./features/workspace/WorkspaceNameDialog";
import { PrimaryToolSwitch } from "./features/workspace/PrimaryToolSwitch";
import { tools, TOOL_GROUPS, type ToolId, type ToolGroupId } from "./features/workspace/toolDefinitions";
import { useToolPanel, SIDEBAR_POPUP_SELECTOR } from "./features/workspace/useToolPanel";
import { SIDEBAR_CENTER_MIN_PERCENT, sidebarDefaultPercent, sidebarMaxPercent, sidebarMinPercent } from "./features/workspace/sidebarWidth";
import { WindowTitleBar } from "./shell/WindowTitleBar";
import { useToast } from "./shell/useToast";
import { ToastNotice } from "./shell/ToastNotice";
import { TerminalWorkspaceLayout } from "./features/terminal/TerminalWorkspaceLayout";
import { agentPaneView } from "./features/agents/agentTerminals";
import { buildTerminalLayout, terminalViewKey } from "./features/terminal/terminalLayoutTree";
import type { TerminalSession } from "./features/terminal/terminalTypes";
import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "./styles/typography.css";
import { TerminalOpenDialog } from "./features/terminal/TerminalOpenDialog";
import { TerminalConfirmDialog } from "./features/terminal/TerminalConfirmDialog";
import "./styles/app.css";
import "./styles/themes.css";
import "./styles/workbench-ux.css";
import "./styles/git-ux.css";
import "./styles/shell-ux.css";
import "./styles/main-ux.css";
import "./styles/ember-shell.css";
import "./features/terminal/terminal-ember.css";
import { folderChoices, readRecentTerminalFolders } from "./features/terminal/terminalOpenTarget";
import { useTerminalWorkspaces } from "./features/terminal/useTerminalWorkspaces";
import { useTerminalSessions } from "./features/terminal/useTerminalSessions";
import { useWorkspaceFileActions } from "./features/workspace/useWorkspaceFileActions";
import { readTerminalWorkspaceState, syncTerminalGroups, updateActiveTerminalGroup, type TerminalWorkspaceState } from "./features/terminal/terminalWorkspaceState";
import { useTerminalAttention } from "./features/terminal/useTerminalAttention";
import { attentionSettingsOf, findTerminalOwner } from "./features/terminal/terminalAttention";
import { createEmptyEditorWorkspaceState, type EditorWorkspaceState } from "./features/editor/editorWorkspaceState";

import { useEditorFiles } from "./features/editor/useEditorFiles";
import { useEditorGroups } from "./features/editor/useEditorGroups";
import { useWindowCloseGuard } from "./shell/useWindowCloseGuard";
import { useKeyboardShortcuts } from "./shell/useKeyboardShortcuts";

import { HELP_SHORTCUTS } from "./features/settings/helpShortcuts";

function App() {
  const [activeTool, setActiveTool] = useState<ToolId>("terminal");
  const { toolPanelAutoHide, setToolPanelAutoHide, toolsPanelRef, toolsPanelCollapsed, setToolsPanelCollapsed, toolClickRef, sidebarPressEventRef, sidebarPointerRef, sidebarPercentRef, sidebarCollapsedRef, sidebarReadyRef, sidebarPxRef, shellBodyRef, workspaceWidthRef, workspaceWidth } = useToolPanel();
  const lastToolByGroupRef = useRef<Record<ToolGroupId, ToolId>>({ workspace: "terminal", git: "changes" });
  const [activeMainView, setActiveMainView] = useState<"code" | "terminals">("terminals");
  const [terminalLayoutMode, setTerminalLayoutMode] = useState<TerminalLayoutMode>("tiled");
  const [appHosted, setAppHosted] = useState(false);
  const [stageHost, setStageHost] = useState<HTMLDivElement | null>(null);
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
  const appsSupported = isWindowsPlatform();
  const design = useDesign();
  const [appPanelOpen, setAppPanelOpen] = useState(() => appsSupported && readDockPrefs().open);
  const setAppPanel = useCallback((next: boolean) => { setAppPanelOpen(next); writeDockPrefs({ open: next }); }, []);
  /** The app selection drawn inside the panel; the rail's Apps button toggles it, launching an app leaves it. */
  const [appBrowse, setAppBrowse] = useState(false);
  const [openApps, setOpenApps] = useState<RailApp[]>([]);
  const [activeAppId, setActiveAppId] = useState<string | null>(null);
  const [appActivateRequest, setAppActivateRequest] = useState<{ id: string; seq: number } | null>(null);
  const [appContextMenuRequest, setAppContextMenuRequest] = useState<{ id: string; top: number; left: number; seq: number } | null>(null);
  const appDragRef = useRef<AppDragHandle | null>(null);
  const handleAppsChange = useCallback((nextApps: RailApp[], nextActive: string | null) => {
    setOpenApps(nextApps);
    setActiveAppId(nextActive);
  }, []);
  const openAppPanel = useCallback((browseNext?: boolean) => {
    if (design.active) design.close();
    setAppPanel(true);
    if (browseNext !== undefined) setAppBrowse(browseNext);
  }, [design.active, design.close, setAppPanel]);
  const selectRailApp = useCallback((id: string) => {
    if (appDragRef.current?.consumeSuppressClick()) return;
    if (appPanelOpen && !appBrowse && activeAppId === id) {
      setAppPanel(false);
      return;
    }
    openAppPanel(false);
    setAppActivateRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
  }, [activeAppId, appBrowse, appPanelOpen, openAppPanel, setAppPanel]);
  const openRailAppContextMenu = useCallback((id: string, anchor: { top: number; left: number }) => {
    setAppContextMenuRequest((prev) => ({ id, top: anchor.top, left: anchor.left, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const toggleAppBrowse = useCallback(() => {
    if (appPanelOpen && (appBrowse || !appHosted)) {
      setAppPanel(false);
      setAppBrowse(false);
      return;
    }
    openAppPanel(true);
  }, [appBrowse, appHosted, appPanelOpen, openAppPanel, setAppPanel]);
  const toggleDesign = useCallback(() => {
    if (design.active) {
      design.close();
      return;
    }
    setAppPanel(false);
    setAppBrowse(false);
    void design.open();
  }, [design.active, design.close, design.open, setAppPanel]);
  useEffect(() => {
    if (design.active) {
      setAppPanel(false);
      setAppBrowse(false);
    }
  }, [design.active, setAppPanel]);
  const [settingsInitialSection, setSettingsInitialSection] = useState<SectionId>("appearance");
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [folderReveal, setFolderReveal] = useState<{ workspaceId: string; root: string; path: string } | null>(null);
  const [openWorkspaceOpen, setOpenWorkspaceOpen] = useState(false);

  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [settings, setSettings] = useAppSettings();
  const floatingModeSetterRef = useRef<((mode: TerminalLayoutMode) => void) | null>(null);
  const {
    activeTerminalWorkspace, updateTerminalWorkspace, addTerminalGroup, chooseTerminalGroup, moveTerminalToGroup, closeTerminalGroup,
    dockTerminalToTiledLayout, renameTerminalGroup, focusTerminal, moveTerminal, resizeLayoutSplit, activateWorkspace, createWorkspace,
    renameWorkspace, deleteWorkspace, addWorkspaceFolders, activateWorkspaceFolder, removeWorkspaceFolder, openFolderWorkspace,
  } = useTerminalWorkspaces({ terminalWorkspaceState, setTerminalWorkspaceState, terminals, setTerminals, setEditingTerminalId, setTerminalViews, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, showToast, dismissToast });
  // Where the hosted app is shown (issue #106) and the app marks: global, or per workspace with the
  // "Apps per workspace" setting (issue #137), which also gives each workspace its own hosted apps.
  const { icons: appIcons, setIcon: setAppIcon, placement: appPlacement, setPlacement: changeAppPlacement, scope: appScope } = useWorkspaceApps({
    enabled: appsSupported && settings.appsPerWorkspace === true,
    workspaceId: activeTerminalWorkspace?.id ?? null,
    workspaceIds: terminalWorkspaceState.workspaces.map((workspace) => workspace.id),
  });
  const stageMode = appHosted && stageHost ? effectivePlacement(appPlacement, terminalLayoutMode) : null;
  const {
    handleTerminalExit, terminalOpenPrompt, finishTerminalOpenPrompt, browseTerminalFolder, automaticTerminalName, startTerminal, lastTerminalGroupRef,
    closeTerminal, deleteTerminalGroup, splitActiveTerminal, addTerminalToWorkspace, addTerminalToActiveGroup, addTerminalToGroupDirectly,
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
  // One repository read per opened folder, used by the Git Changes view.
  const [repositoryNonce, setRepositoryNonce] = useState(0);
  const repositoryEntries = useRepositoryEntries(workspaceFolders, repositoryNonce);
  const activeTerminalId = activeTerminalWorkspace?.activeTerminalId ?? null;
  const layout = activeTerminalWorkspace?.layout ?? null;
  const activeEditorWorkspace = editorWorkspaces[activeTerminalWorkspace?.id ?? ""] ?? createEmptyEditorWorkspaceState();
  const { editorLayoutMode, createEditorGroup, registerEditorLayoutControl, changeEditorLayoutMode, activateEditorGroup, moveEditorTab, closeEditorGroup, selectEditorTab } = useEditorGroups({ activeTerminalWorkspace, setEditorWorkspaces, setActiveMainView });
  const { openEditorFile, openCommitFileInEditor, saveEditorFile, closeEditorTab, editorWorkspacesRef } = useEditorFiles({ activeTerminalWorkspace, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, settings, repoPath, setActiveMainView, setActiveTool });

  const activeToolGroup = TOOL_GROUPS.find((group) => group.toolIds.includes(activeTool)) ?? TOOL_GROUPS[0];
  lastToolByGroupRef.current[activeToolGroup.id] = activeTool;

  const handleToolClick = (toolId: ToolId, clickCount: number) => {
    setActiveTool(toolId);
    // Editor/Terminal only swap the side panel; the main area changes when a file or terminal is opened.
    if (toolId === "changes" || toolId === "graph") setActiveMainView("code");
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

  const externalChange = useExternalSettingsChange();
  const { closePrompt } = useWindowCloseGuard({ editorWorkspacesRef, terminalsRef, saveEditorFile });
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
  // Picking a terminal in the sidebar always focuses that terminal in its group, whether the group
  // is the current one or not. The group's all-terminals view is only entered from "Show all".
  const selectTerminalFromSidebar = (groupId: string, terminalId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    setActiveMainView("terminals");
    const key = terminalViewKey(workspace.id, groupId);
    if (groupId !== workspace.activeGroupId) chooseTerminalGroup(groupId);
    setTerminalViews((current) => ({ ...current, [key]: terminalId }));
    focusTerminal(terminalId);
  };
  // Agent attention (issue #154): a clicked toast brings its terminal forward from any workspace or group.
  const revealTerminal = (terminalId: string) => {
    const owner = findTerminalOwner(terminalWorkspaceState.workspaces, terminalId);
    if (!owner) return;
    if (owner.workspaceId !== activeTerminalWorkspace?.id) activateWorkspace(owner.workspaceId);
    setActiveMainView("terminals");
    updateTerminalWorkspace(owner.workspaceId, (workspace) => workspace.activeGroupId === owner.groupId ? workspace : syncTerminalGroups(workspace, workspace.groups, owner.groupId));
    setTerminalViews((current) => ({ ...current, [terminalViewKey(owner.workspaceId, owner.groupId)]: terminalId }));
    focusTerminal(terminalId);
  };
  const groupFocusedTerminalId = focusedTerminalView && activeGroupTerminalIds.includes(focusedTerminalView) ? focusedTerminalView : null;
  // Sub-agents stay out of the split layout: the pane area shows one only while it is the focused terminal.
  const agentPane = agentPaneView({ layout, visibleIds: activeGroupTerminalIds, focusedId: groupFocusedTerminalId, activeId: activeTerminalId, terminals: activeWorkspaceTerminals });
  useTerminalAttention({ settings: attentionSettingsOf(settings), mainView: activeMainView, visibleTerminalIds: activeGroupTerminalIds, focusedTerminalId: groupFocusedTerminalId, terminals, onReveal: revealTerminal });
  useKeyboardShortcuts({ terminalOpenPrompt, settingsOpen, quickOpenOpen, setQuickOpenOpen, setActiveTool, setActiveMainView, startTerminal, closeTerminal, activeTerminalId, splitActiveTerminal, activeGroupTerminals, focusTerminal, focusedTerminalView, activeTerminalWorkspace, activeViewKey, setTerminalViews, exitTerminalFocus: () => selectTerminalView(null) });

  const activeTerminal = useMemo(
    () => terminals.find((terminal) => terminal.id === activeTerminalId),
    [activeTerminalId, terminals],
  );

  const activeEditorGroup = activeEditorWorkspace.groups.find((group) => group.id === activeEditorWorkspace.activeGroupId);
  const activeEditorTab = activeEditorWorkspace.tabs.find((tab) => tab.id === activeEditorGroup?.activeTabId);
  const titlebarBreadcrumb = activeMainView === "terminals"
    ? `Terminal · ${activeTerminalGroup?.name ?? "Terminal"}`
    : activeTool === "changes" || activeTool === "graph"
      ? [activeTool === "changes" ? "Git Changes" : "Git Graph", ...(activeTool === "graph" && activeEditorTab?.sourceCommitId ? [activeEditorTab.sourceCommitId.slice(0, 7)] : []), ...(activeEditorTab ? [activeEditorTab.name] : [])].join(" · ")
      : activeEditorTab ? `Editor · ${activeEditorTab.name}` : "Editor";

  // Focus leaving the sidebar (the rail or the panel) for something outside it collapses the auto-hidden panel.
  // Focus moving within the rail, the panel or a popup keeps it open; so does a focus change caused by a press inside.
  const handleSidebarFocusLeave = (event: { currentTarget: Element; relatedTarget: EventTarget | null }) => {
    const next = event.relatedTarget as Element | null;
    if (!toolPanelAutoHide || sidebarPointerRef.current) return;
    if (next && (event.currentTarget.contains(next) || next.closest(".tools-panel, .left-rail") || next.closest(SIDEBAR_POPUP_SELECTOR))) return;
    toolsPanelRef.current?.collapse();
    setToolsPanelCollapsed(true);
  };

  return (
    <main className="app-shell" data-theme={settings.theme} style={{ "--editor-font-family": settings.editorFontFamily, "--editor-font-size": settings.editorFontSize + "px", "--terminal-font-family": settings.terminalFontFamily, "--terminal-font-size": settings.terminalFontSize + "px", "--terminal-scrollback": String(settings.terminalScrollback ?? DEFAULT_TERMINAL_SCROLLBACK), "--terminal-gpu-rendering": normalizeTerminalGpuRendering(settings.terminalGpuRendering) ? "on" : "off" } as CSSProperties}>
      <WindowTitleBar breadcrumb={titlebarBreadcrumb} workspace={<WorkspaceFolderMenu workspaces={terminalWorkspaceState.workspaces} activeId={activeTerminalWorkspace?.id ?? ""} folders={workspaceFolders} activePath={repoPath} onActivateWorkspace={activateWorkspace} onCreateWorkspace={createWorkspace} onOpenFolder={() => void openFolderWorkspace()} onOpenWorkspace={() => setOpenWorkspaceOpen(true)} onRenameWorkspace={renameWorkspace} onDeleteWorkspace={() => void deleteWorkspace()} onAddFolder={() => void addWorkspaceFolders()} onActivateFolder={(path) => void activateWorkspaceFolder(path, [], { changeTerminalDirectory: false })} onRemoveFolder={removeWorkspaceFolder} onOpenTerminalHere={(path) => handleFolderContextAction("open-terminal", { root: path, path, isWorkspaceRoot: true })} />} usage={<AgentUsageIndicator enabled={settings.agentUsageEnabled} />} />

      <div className="shell-body" ref={shellBodyRef}>
      <LeftActivityRail
        activeTool={activeTool}
        workspaceTool={lastToolByGroupRef.current.workspace}
        gitTool={lastToolByGroupRef.current.git}
        onToolClick={handleToolClick}
        onOpenSettings={(section) => { setSettingsInitialSection(section ?? "appearance"); setSettingsOpen(true); }}
        autoHide={toolPanelAutoHide}
        onToggleAutoHide={() => setToolPanelAutoHide((enabled) => !enabled)}
        onPointerDownCapture={(event) => { sidebarPressEventRef.current = event.nativeEvent; }} onBlurCapture={handleSidebarFocusLeave}
      />
      <PanelGroup direction="horizontal" className="workspace">
        <Panel ref={toolsPanelRef} defaultSize={sidebarDefaultPercent(workspaceWidth)} onResize={(size) => { sidebarPercentRef.current = size; sidebarReadyRef.current = true; }} onCollapse={() => { sidebarCollapsedRef.current = true; setToolsPanelCollapsed(true); }} onExpand={() => { sidebarCollapsedRef.current = false; setToolsPanelCollapsed(false); }} minSize={sidebarMinPercent(workspaceWidth)} maxSize={sidebarMaxPercent(workspaceWidth)} collapsible collapsedSize={0} className="tools-panel" data-autohide-collapsed={toolsPanelCollapsed ? "true" : "false"} onPointerDownCapture={(event) => {
          sidebarPressEventRef.current = event.nativeEvent;
        }} onBlurCapture={handleSidebarFocusLeave}>
          <div className="workspace-tool-layout">
            <div className="workspace-sidebar-content" inert={toolsPanelCollapsed}>
            <section className="tool-content" aria-label={tools.find((tool) => tool.id === activeTool)?.label}>
              {activeTool === "terminal" || activeTool === "explorer" ? <WorkspacePanel key={activeTerminalWorkspace?.id ?? ""} version={CURRENT_VERSION} onOpenVersion={() => setReleaseNotesOpen(true)} toolSwitch={primaryToolSwitch} mode={activeTool === "terminal" ? "terminal" : "files"} terminalLayoutMode={terminalLayoutMode} onChangeTerminalLayoutMode={changeTerminalLayoutMode} activeTerminalGroupName={activeTerminalGroup?.name ?? "Terminal"} editorLayoutMode={editorLayoutMode} onChangeEditorLayoutMode={changeEditorLayoutMode} onGoToFile={() => { if (!settingsOpen) setQuickOpenOpen(true); }} onCreateEditorGroup={createEditorGroup} workspaces={terminalWorkspaceState.workspaces} activeWorkspaceId={activeTerminalWorkspace?.id ?? ""} onActivateWorkspace={activateWorkspace} onCreateWorkspace={createWorkspace} onOpenWorkspace={() => setOpenWorkspaceOpen(true)} onOpenFolder={() => void openFolderWorkspace()} onRenameWorkspace={renameWorkspace} onDeleteWorkspace={() => void deleteWorkspace()} folders={workspaceFolders} activePath={repoPath} onAdd={() => void addWorkspaceFolders()} onActivate={(path) => void activateWorkspaceFolder(path, [], { changeTerminalDirectory: false })} onRemove={removeWorkspaceFolder} collapseOtherFolders={settings.rootFolderExpansion !== "independent"} onOpenFile={(root, entry) => void openEditorFile({ id: `workspace:${root}:${entry.path}`, root, path: entry.path, name: entry.name, size: entry.size ?? undefined })} onFolderContextAction={handleFolderContextAction} refreshRequest={workspaceFolderRefresh} revealRequest={folderReveal?.workspaceId === activeTerminalWorkspace?.id ? folderReveal : null} onRevealHandled={() => setFolderReveal(null)} terminalGroups={activeTerminalWorkspace?.groups ?? []} activeTerminalGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} activeTerminalId={activeTerminalId ?? ""} terminals={activeWorkspaceTerminals} onCreateTerminalGroup={addTerminalGroup} onCloseTerminalGroup={closeTerminalGroup} onDeleteTerminalGroup={deleteTerminalGroup} onRenameTerminalGroup={renameTerminalGroup} onSelectTerminalGroup={(groupId) => { chooseTerminalGroup(groupId); setActiveMainView("terminals"); }} onSelectTerminal={selectTerminalFromSidebar} onAddTerminal={() => { setActiveMainView("terminals"); selectTerminalView(null); void addTerminalToWorkspace(); }} onAddTerminalToGroup={(groupId) => { setActiveMainView("terminals"); selectTerminalView(null); void addTerminalToGroupDirectly(groupId); }} onRenameTerminal={(groupId, terminal) => { selectTerminalFromSidebar(groupId, terminal.id); beginRenameTerminal(terminal); }} onRenameTerminalName={renameTerminalName} onMoveTerminal={moveTerminalToGroup} onCloseTerminal={(terminalId) => void closeTerminal(terminalId)} /> : activeTool === "changes" ? <><div className="git-tool-switch">{primaryToolSwitch}</div><GitChanges key={activeTerminalWorkspace?.id ?? ""} repoPaths={workspaceFolders} shared={{ entries: repositoryEntries, refresh: () => setRepositoryNonce((value) => value + 1) }} onOpenRepository={() => void addWorkspaceFolders()} onOpenFile={(root, relativePath) => { const absolute = joinRepoPath(root, relativePath); void openEditorFile({ id: `workspace:${root}:${absolute}`, root, path: absolute, name: relativePath.split("/").pop() ?? relativePath }); }} onOpenDiff={(root, change, staged, summary) => void openEditorFile({ id: `gitdiff:${root}:${staged ? "index" : "worktree"}:${change.path}`, root, path: change.path, name: change.path.split(/[\\/]/).pop() ?? change.path, view: "diff", diffStaged: staged, diffSummary: summary })} onOpenCommitFile={(root, commit, file) => openCommitFileInEditor(commit, file, root)} onError={showToast} /></> : <><div className="git-tool-switch">{primaryToolSwitch}</div><GitGraphPanel key={activeTerminalWorkspace?.id ?? ""} repoPaths={workspaceFolders} onOpenRepository={() => void addWorkspaceFolders()} onError={showToast} onOpenFile={openCommitFileInEditor} /></>}
            </section>
            </div>
          </div>
        </Panel>
        <PanelResizeHandle className="resize-handle" aria-label="Resize developer tools" onDragging={(dragging) => {
          // Only a finished drag is a user choice: remember it in px against the current workspace width.
          if (dragging || sidebarCollapsedRef.current) return;
          sidebarPxRef.current = sidebarPercentRef.current * workspaceWidthRef.current / 100;
        }} />
        <Panel minSize={SIDEBAR_CENTER_MIN_PERCENT} className="terminal-panel">
          <div className="stage">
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
            onSave={(tabId) => void saveEditorFile(tabId)}
            onOpenSource={(tab) => void openEditorFile({ id: tab.id, root: tab.root, path: tab.path, name: tab.name, view: "text" })}
            onMoveTab={moveEditorTab}
            onCloseGroup={closeEditorGroup}
            onModeState={registerEditorLayoutControl}
          />} terminal={<div className="terminal-workspace-view" ref={setStageHost} data-app-stage={stageMode?.mode ?? "panel"} data-app-edge={stageMode?.mode === "split" ? stageMode.edge : undefined}>
          {/* Full stage: the terminals stay mounted and running, only hidden. */}
          <div className="app-stage-terminals" hidden={stageMode?.mode === "full"}>
          <section className="terminal-surface" aria-label="Terminal workspace">
            <TerminalWorkspaceLayout layout={agentPane.layout} focusedTerminalId={groupFocusedTerminalId} terminals={activeWorkspaceTerminals} visibleTerminalIds={agentPane.visibleIds} workspaceId={`${activeTerminalWorkspace?.id ?? ""}:${activeTerminalGroup?.id ?? ""}`} onDockToTiledLayout={dockTerminalToTiledLayout} onModeState={registerFloatingLayoutControl} activeTerminalId={agentPane.activeId} onLinkHint={showToast} onFocus={focusTerminal} onExit={handleTerminalExit} onClose={closeTerminal} onMove={moveTerminal} onResize={resizeLayoutSplit} groups={activeTerminalWorkspace?.groups ?? []} activeGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} editingTerminalId={editingTerminalId} terminalNameDraft={terminalNameDraft} nameInputRef={terminalNameInputRef} onBeginRename={beginRenameTerminal} onChangeRenameDraft={setTerminalNameDraft} onSaveRename={saveTerminalName} onCancelRename={cancelTerminalRename} onMoveToGroup={moveTerminalToGroup} onSplit={(terminalId) => void splitActiveTerminal("horizontal", terminalId)} onToggleFocus={(id) => selectTerminalView(focusedTerminalView === id ? null : id)} />
            {agentPane.visibleIds.length === 0 && (workspaceFolders.length === 0 && activeWorkspaceTerminalIds.length === 0
              ? <WelcomeScreen onOpenFolder={() => void openFolderWorkspace()} onOpenWorkspace={() => setOpenWorkspaceOpen(true)} onNewTerminal={() => void addTerminalToActiveGroup()} recent={terminalWorkspaceState.workspaces.filter((workspace) => workspace.id !== activeTerminalWorkspace?.id && workspace.folderPaths.length > 0).sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)).slice(0, 3).map((workspace) => ({ id: workspace.id, name: workspace.name, path: workspace.rootPath, lastUsedAt: workspace.lastUsedAt }))} onOpenRecent={activateWorkspace} />
              : <div className="terminal-placeholder"><div className="welcome-title">Terminal group is empty</div><p>Add a terminal to get started.</p><button className="primary-button" onClick={() => void addTerminalToActiveGroup()} type="button">New Terminal</button></div>)}

            <div className="pane-live-status" aria-live="polite" aria-atomic="true">{activeTerminal ? activeTerminal.name + ", " + activeTerminal.shellLabel : "No terminal"}</div>
          </section>
          </div>
          </div>} />
          </div>
        </Panel>
      </PanelGroup>
      {appsSupported && <AppPanelDock open={appPanelOpen} onClose={() => setAppPanel(false)} onOpen={() => openAppPanel()} browse={appBrowse} onBrowseChange={setAppBrowse} placement={appPlacement} layout={terminalLayoutMode} stageHost={stageHost} onPlacementChange={changeAppPlacement} onHostedChange={setAppHosted} onAppsChange={handleAppsChange} activateRequest={appActivateRequest} contextMenuRequest={appContextMenuRequest} dragRef={appDragRef} appIcons={appIcons} onAppIconChange={setAppIcon} scope={appScope} />}
      {appsSupported && design.active && <DesignPane design={design} />}
      <RightActivityRail unsupported={!appsSupported} appsOpen={appPanelOpen && (appBrowse || !appHosted)} onToggleApps={toggleAppBrowse} apps={openApps} activeAppId={appPanelOpen && !appBrowse ? activeAppId : null} appIcons={appIcons} onSelectApp={selectRailApp} onAppContextMenu={openRailAppContextMenu} onAppPointerDown={(id, event) => appDragRef.current?.begin(id, event)} designOpen={design.active} onToggleDesign={appsSupported ? toggleDesign : undefined} />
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
          if (file.isDir) {
            setActiveTool("explorer");
            if (toolsPanelCollapsed) {
              toolsPanelRef.current?.expand();
              setToolsPanelCollapsed(false);
            }
            setFolderReveal({ workspaceId: file.workspaceId, root: file.root, path: file.path });
            return;
          }
          void openEditorFile({ id: `workspace:${file.root}:${file.path}`, root: file.root, path: file.path, name: file.name, size: file.size ?? undefined }, file.workspaceId);
        }}
      />}
      {terminalOpenPrompt && <TerminalOpenDialog ask={terminalOpenPrompt.ask} folders={folderChoices(activeTerminalWorkspace?.rootPath ?? "", activeTerminalWorkspace?.folderPaths ?? [], readRecentTerminalFolders())} initialFolder={terminalOpenPrompt.folder ?? activeTerminalWorkspace?.rootPath ?? null} groups={activeTerminalWorkspace?.groups ?? []} activeGroupId={activeTerminalWorkspace?.activeGroupId ?? ""} fixedGroupId={terminalOpenPrompt.groupId} automaticNameFor={(groupId) => groupId === null ? automaticTerminalName([]) : automaticTerminalName(activeTerminalWorkspace?.groups.find((group) => group.id === groupId)?.terminalIds ?? [])} onBrowse={browseTerminalFolder} onConfirm={finishTerminalOpenPrompt} onCancel={() => finishTerminalOpenPrompt(null)} />}
      {openWorkspaceOpen && <OpenWorkspaceDialog workspaces={terminalWorkspaceState.workspaces} activeId={activeTerminalWorkspace?.id ?? ""} onOpen={(id) => { activateWorkspace(id); setOpenWorkspaceOpen(false); }} onClose={() => setOpenWorkspaceOpen(false)} onCreate={() => { setOpenWorkspaceOpen(false); createWorkspace(); }} onRename={(id) => { setOpenWorkspaceOpen(false); renameWorkspace(id); }} onDelete={(id) => { setOpenWorkspaceOpen(false); void deleteWorkspace(id); }} />}
      <TerminalConfirmDialog />
      <WorkspaceNameDialog />
      {closePrompt && <CloseAppsDialog terminals={closePrompt.terminals} apps={closePrompt.apps} unsaved={closePrompt.unsaved} onChoose={closePrompt.answer} onSave={(tabId) => void closePrompt.save(tabId)} onSaveAll={() => void closePrompt.saveAll()} />}
      {externalChange.current && <ExternalChangeDialog file={externalChange.current} onResolve={externalChange.resolve} />}
      {releaseNotesOpen && <ReleaseNotesDialog onClose={() => setReleaseNotesOpen(false)} />}
      {settingsOpen && <SettingsDialog initialSection={settingsInitialSection} settings={settings} shortcuts={HELP_SHORTCUTS} onSettingsChange={setSettings} onClose={closeSettings} />}
      <ClaudeStatusLineConsent settings={settings} onSettingsChange={setSettings} blocked={closePrompt !== null || externalChange.current !== null || releaseNotesOpen} />
      {toast && <ToastNotice toast={toast} onDismiss={dismissToast} />}
    </main>
  );
}

export default App;
