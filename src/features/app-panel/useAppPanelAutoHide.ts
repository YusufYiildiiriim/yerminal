import { useCallback, useEffect, useRef, useState } from "react";
import { SIDEBAR_POPUP_SELECTOR } from "../workspace/useToolPanel";

export const APP_PANEL_AUTO_HIDE_KEY = "yerminal.app-panel-auto-hide";
/** The right column (app dock and rail) counts as the panel: presses there never collapse it. */
const PANEL_SELECTOR = ".app-panel, .right-rail";
/** The title bar usage trigger and its popover (portaled) do not collapse the panel either. */
const TITLEBAR_EXEMPT_SELECTOR = ".agent-usage-indicator, .agent-usage-popover";
/** Open modals whose backdrop is a plain element: presses on them never collapse the panel. */
const MODAL_SELECTOR = '[aria-modal="true"], .settings-overlay, .git-confirm-backdrop, .terminal-open-backdrop';

function readAutoHide(): boolean {
  try {
    return localStorage.getItem(APP_PANEL_AUTO_HIDE_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Auto-hide for the right app panel, mirroring the left sidebar.
 *
 * `open` is the stored preference (dockPrefs), and it is only written by the user's own Apps toggle or the dock's close
 * button. Auto-hide is a visual layer on top of it: `collapsed` lives in memory, so hiding the panel never overwrites the
 * stored open state, on mount or later. While auto-hide is on and the panel is visible, a press outside the right column,
 * the title bar usage control, or a popup collapses it. Window blur does not, because the hosted app window takes focus
 * when it is clicked.
 */
export function useAppPanelAutoHide({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const [autoHide, setAutoHide] = useState(readAutoHide);
  const [collapsed, setCollapsed] = useState(readAutoHide);
  const visible = open && !collapsed;
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  useEffect(() => {
    try {
      localStorage.setItem(APP_PANEL_AUTO_HIDE_KEY, String(autoHide));
    } catch {
      // The setting still works for this session.
    }
  }, [autoHide]);

  useEffect(() => {
    if (!autoHide || !visible) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && (target.closest(PANEL_SELECTOR) || target.closest(TITLEBAR_EXEMPT_SELECTOR) || target.closest(SIDEBAR_POPUP_SELECTOR))) return;
      if (document.querySelector(MODAL_SELECTOR)) return;
      setCollapsed(true);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [autoHide, visible]);

  const toggleAutoHide = useCallback(() => {
    const next = !autoHide;
    setAutoHide(next);
    setCollapsed(next);
  }, [autoHide]);

  // The Apps toggle: a visible panel is closed (stored), a hidden one is shown (stored open, not collapsed).
  const toggleOpen = useCallback(() => {
    if (visible) {
      setOpenRef.current(false);
    } else {
      setCollapsed(false);
      setOpenRef.current(true);
    }
  }, [visible]);

  return { visible, autoHide, toggleAutoHide, toggleOpen };
}
