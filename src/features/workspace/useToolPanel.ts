import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { SIDEBAR_DEFAULT_PERCENT, preservedSidebarPercent, sidebarDefaultPercent, workspacePanelWidthPx } from "./sidebarWidth";
import type { ToolId } from "./toolDefinitions";

const TOOL_PANEL_AUTO_HIDE_KEY = "yerminal.tool-panel-auto-hide";
// Popups opened from the sidebar (dialogs, menus, listboxes) count as part of it while auto-hide is on.
export const SIDEBAR_POPUP_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';
// Open modals whose backdrop is a plain element (the role sits on an inner node): presses on them never collapse the sidebar.
const SIDEBAR_MODAL_SELECTOR = '[aria-modal="true"], .settings-overlay, .git-confirm-backdrop, .terminal-open-backdrop';

export function useToolPanel() {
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
  // The sidebar's px limits are percents of the PanelGroup (workspace) width minus its handles; the open app dock sits outside it,
  // so measuring the group keeps the sidebar minimum in px when the dock opens or is resized.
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
      // The Panel percents are of the PanelGroup width minus its resize handles; the shell body is wider (padding, gap, right rail, dock).
      const groupWidth = workspace.getBoundingClientRect().width;
      if (!(groupWidth > 0)) return;
      const handles = Array.from(workspace.querySelectorAll<HTMLElement>("[data-panel-resize-handle-id]"), (handle) => handle.getBoundingClientRect().width);
      const next = workspacePanelWidthPx(groupWidth, handles);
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
    if (sidebarPxRef.current === null) sidebarPxRef.current = sidebarDefaultPercent(width) * width / 100;
    if (!sidebarReadyRef.current || sidebarCollapsedRef.current) return;
    toolsPanelRef.current?.resize(preservedSidebarPercent(sidebarPxRef.current, width));
  }, [workspaceWidth]);
  // The first measurement arrives after the Panel mounted with a window-based default; re-apply once the Panel has registered (passive effects run after commit), without waiting for its first resize callback.
  useEffect(() => {
    if (sidebarCollapsedRef.current || sidebarPxRef.current === null) return;
    try {
      toolsPanelRef.current?.resize(preservedSidebarPercent(sidebarPxRef.current, workspaceWidth));
    } catch {
      // The Panel is not registered yet; its next onResize re-applies through the layout effect above.
    }
  }, [workspaceWidth]);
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
      // Expand only a Panel that auto-hide collapsed; on mount it is already open and expanding it is a no-op.
      if (sidebarCollapsedRef.current) toolsPanelRef.current?.expand();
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

  return { toolPanelAutoHide, setToolPanelAutoHide, toolsPanelRef, toolsPanelCollapsed, setToolsPanelCollapsed, toolClickRef, sidebarPressEventRef, sidebarPointerRef, sidebarPercentRef, sidebarCollapsedRef, sidebarReadyRef, sidebarPxRef, shellBodyRef, workspaceWidthRef, workspaceWidth };
}
