import { type FocusEvent as ReactFocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { tools, type ToolId } from "../features/workspace/toolDefinitions";
import type { SectionId } from "../features/settings/SettingsDialog";

// Left activity rail: a card of its own beside the workspace Panel. The design reference draws two rails.
// Terminals view: Terminals / Editor / Git on top, Settings and the sidebar toggle below.
// Editor and Git views: terminal / workspaces (Git) / code (Editor) / settings on top, profile and preferences below.
const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
const toolIcon = (id: ToolId) => tools.find((tool) => tool.id === id)?.icon;
const icons: Record<string, ReactNode> = {
  settings: <svg {...iconProps}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>,
  sidebar: <svg {...iconProps}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>,
  workspaces: <svg {...iconProps}><circle cx="12" cy="6" r="3" /><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /></svg>,
  profile: <svg {...iconProps}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.2 18.4a7 7 0 0 1 11.6 0" /></svg>,
  preferences: <svg {...iconProps}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></svg>,
};

export function LeftActivityRail({ activeTool, gitTool, onToolClick, onOpenSettings, autoHide, onToggleAutoHide, appsOpen, onToggleApps, onPointerDownCapture, onBlurCapture }: {
  activeTool: ToolId;
  // The Git view the rail returns to: the last Git tool in use.
  gitTool: ToolId;
  onToolClick: (toolId: ToolId, clickCount: number) => void;
  onOpenSettings: (section?: SectionId) => void;
  autoHide: boolean;
  onToggleAutoHide: () => void;
  // Terminals view: the Apps button opens and closes the app panel.
  appsOpen: boolean;
  onToggleApps: () => void;
  // The rail sits outside the Panel, so presses on it report to the sidebar press tracker here.
  onPointerDownCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  onBlurCapture: (event: ReactFocusEvent<HTMLElement>) => void;
}) {
  const inTerminals = activeTool === "terminal";
  const inEditor = activeTool === "explorer";
  const inGit = activeTool === "changes" || activeTool === "graph";
  const nav = (key: string, label: string, icon: ReactNode, selected: boolean, toolId: ToolId) => (
    <button key={key} className={`tool-sidebar-item main-btn ${selected ? "selected" : ""}`} onClick={(event) => onToolClick(toolId, event.detail)} type="button" aria-label={label} aria-pressed={selected} title={`${label} · Double-click to toggle panel`}>
      <span className="tool-sidebar-icon" aria-hidden="true">{icon}</span>
    </button>
  );
  const action = (key: string, label: string, icon: ReactNode, onClick: () => void, dialog = false) => (
    <button key={key} className="tool-sidebar-settings" type="button" aria-label={label} title={label} aria-haspopup={dialog ? "dialog" : undefined} onClick={onClick}>
      <span className="tool-sidebar-icon" aria-hidden="true">{icon}</span>
    </button>
  );
  return <nav className="tool-sidebar left-rail" aria-label="Workspace tools" onPointerDownCapture={onPointerDownCapture} onBlurCapture={onBlurCapture}>
    {inTerminals ? <>
      <div className="rail-group">
        {nav("terminal", "Terminals", toolIcon("terminal"), true, "terminal")}
        {nav("explorer", "Editor", toolIcon("explorer"), false, "explorer")}
        {nav("git", "Git", toolIcon("changes"), false, gitTool)}
        <button className="tool-sidebar-item" type="button" aria-label="Apps" aria-pressed={appsOpen} title="Apps" onClick={onToggleApps}>
          <span className="tool-sidebar-icon" aria-hidden="true"><svg {...iconProps}><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg></span>
        </button>
      </div>
      <div className="rail-group">
        {action("settings", "Settings", icons.settings, () => onOpenSettings(), true)}
        <button className="tool-sidebar-autohide" type="button" aria-label={autoHide ? "Disable automatic hiding of workspace panel" : "Automatically hide workspace panel"} aria-pressed={autoHide} title={autoHide ? "Keep workspace panel visible" : "Automatically hide workspace panel"} onClick={onToggleAutoHide}>
          {icons.sidebar}
        </button>
      </div>
    </> : <>
      <div className="rail-group">
        {nav("terminal", "Terminals", toolIcon("terminal"), false, "terminal")}
        {nav("git", "Git", icons.workspaces, inGit, gitTool)}
        {nav("explorer", "Editor", toolIcon("explorer"), inEditor, "explorer")}
        {action("settings", "Settings", icons.settings, () => onOpenSettings(), true)}
      </div>
      <div className="rail-group">
        {action("profile", "About", icons.profile, () => onOpenSettings("about"), true)}
        {action("preferences", "Preferences", icons.preferences, () => onOpenSettings("editor"), true)}
      </div>
    </>}
  </nav>;
}
