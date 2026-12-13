import { useEffect, useLayoutEffect, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

const VIEWPORT_MARGIN = 8;
const MENU_GAP = 4;

type Rect = { left: number; top: number; right: number; bottom: number };

/**
 * Position for a menu opened from an anchor: right edges aligned, below the anchor when it fits,
 * otherwise above it, and always kept inside the viewport with a margin.
 */
export function fitAnchoredMenu(anchor: Rect, menu: { width: number; height: number }, viewport: { width: number; height: number }): { left: number; top: number } {
  const maxLeft = viewport.width - menu.width - VIEWPORT_MARGIN;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(anchor.right - menu.width, maxLeft));
  const below = anchor.bottom + MENU_GAP;
  if (below + menu.height <= viewport.height - VIEWPORT_MARGIN) return { left, top: below };
  const above = anchor.top - MENU_GAP - menu.height;
  if (above >= VIEWPORT_MARGIN) return { left, top: above };
  // Taller than the space above and below: pin to the top margin so the start of the menu stays reachable.
  return { left, top: VIEWPORT_MARGIN };
}

/**
 * Menus are drawn into the app shell (not beside their trigger) so no panel with overflow:hidden can clip them.
 * Pointer and keyboard events inside a portal still bubble through React, so the menu stops them here.
 */
export function menuPortalHost(): HTMLElement {
  return document.querySelector<HTMLElement>(".app-shell") ?? document.body;
}

/** Event handlers for a portalled menu root: pointer and context events must not reach the pane or row that owns the trigger. */
export const isolatedMenuEvents = {
  onPointerDown: (event: ReactPointerEvent) => event.stopPropagation(),
  onMouseDown: (event: ReactMouseEvent) => event.stopPropagation(),
  onContextMenu: (event: ReactMouseEvent) => event.stopPropagation(),
  onDoubleClick: (event: ReactMouseEvent) => event.stopPropagation(),
  onAuxClick: (event: ReactMouseEvent) => event.stopPropagation(),
};

/**
 * Places an open menu next to its trigger with fixed positioning and closes it on page scroll or window resize.
 * The position is written to the menu element directly, before paint.
 */
export function useAnchoredMenu(open: boolean, triggerRef: RefObject<HTMLElement | null>, menuRef: RefObject<HTMLElement | null>, onDismiss: () => void): void {
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !trigger || !menu) return;
    const { left, top } = fitAnchoredMenu(trigger.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    menu.style.position = "fixed";
    menu.style.right = "auto";
    menu.style.bottom = "auto";
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }, [open, menuRef, triggerRef]);

  useEffect(() => {
    if (!open) return;
    // A scroll inside the menu (its own list) does not close it; any other scroll does.
    const onScroll = (event: Event) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      onDismiss();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [open, menuRef, onDismiss]);
}
