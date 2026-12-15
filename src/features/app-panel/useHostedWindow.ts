import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { overlapsContent, overlayBoxes } from "./overlayGeometry";
import { toDockRect, type DockRect } from "./dockRect";
import type { SnapshotImage } from "./snapshotImage";
import { placeRequest, registerOverlayHideHandler, setHostVisible as setVisible, takeSnapshot, useOverlayHold } from "./hostCommands";

/** Dialogs open and close in bursts; this keeps the overlay check off the hot path of terminal output. */
const OVERLAY_CHECK_DELAY_MS = 50;

/**
 * The hosted native window and its still frame: it is placed over its box, hidden while a dialog or a
 * tab drag covers the box, and hidden while the stage is not drawn. Returns what the dock renders.
 */
export function useHostedWindow({ visibleHere, parked = false, inStage, tabDrag, selection, width, placementKey, hostElement, stageElement, currentRect }: {
  visibleHere: boolean;
  /**
   * The window the backend shows belongs to another workspace (apps per workspace): it is hidden at
   * once, the way it is when the dock is closed, and never closed. It is shown again when the
   * window shown is this workspace's.
   */
  parked?: boolean;
  inStage: boolean;
  tabDrag: boolean;
  /**
   * The app selection is open: the window hides. In the panel the selection stands in for the
   * content (no still frame); with the app in the stage a still frame stands in there.
   */
  selection?: boolean;
  width: number;
  /** The stage host while the app is in it: a card clamped by a shrinking stage moves without resizing the content. */
  stageElement?: () => HTMLElement | null;
  placementKey: string;
  hostElement: () => HTMLElement | null;
  currentRect: () => DockRect | null;
}) {
  const [overlay, setOverlay] = useState(false);
  const [snapshot, setSnapshot] = useState<SnapshotImage | null>(null);
  const overlayHeld = useOverlayHold();
  /** The window is hidden because the stage is not drawn; it is shown again when the stage is drawn. */
  const hiddenByStage = useRef(false);
  /** Whether the window should be visible right now; placement and re-show are skipped while it is covered. */
  const shownRef = useRef(false);
  /** True after prepareOverlayHide has already captured a snapshot and hidden the window. */
  const preHiddenRef = useRef(false);
  /** Shared in-flight pre-hide promise so concurrent callers wait on one snapshot + hide. */
  const preHideInFlightRef = useRef<Promise<void> | null>(null);
  /** Measures and places the window now (the stage slot calls it while a card or divider moves). */
  const placeHook = useRef<(() => void) | null>(null);
  /** Dialogs, menus, a tab drag, an overlay hold and the app selection cover the window: it is hidden and a still frame stands in. */
  const covered = overlay || tabDrag || Boolean(selection) || overlayHeld;

  /** The window may be drawn here: its dock or stage box is there and the window is this workspace's. */
  const here = visibleHere && !parked;
  const hereRef = useRef(here);
  hereRef.current = here;
  const shown = here && !covered;
  shownRef.current = shown;
  /** The selection is drawn in the window's own box: read when the window hides, not a reason to hide again. */
  const selectionHereRef = useRef(false);
  selectionHereRef.current = Boolean(selection) && !inStage;

  // Dialogs and menus are HTML: the native window would be drawn over them. It is hidden only
  // while one of them actually reaches the content area, and a still frame stands in meanwhile.
  useEffect(() => {
    if (!visibleHere || typeof MutationObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      timer = undefined;
      const element = hostElement();
      setOverlay(element ? overlapsContent(overlayBoxes(document), toDockRect(element.getBoundingClientRect()), window.devicePixelRatio) : false);
    };
    const schedule = () => {
      if (timer === undefined) timer = setTimeout(check, OVERLAY_CHECK_DELAY_MS);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    check();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [visibleHere, width, hostElement]);

  useEffect(() => {
    if (!here || !isTauri()) return;
    return registerOverlayHideHandler(async () => {
      if (preHideInFlightRef.current) {
        await preHideInFlightRef.current;
        return;
      }
      if (!hereRef.current || preHiddenRef.current) return;
      // Block placement/rAF immediately while the snapshot and hide are in flight.
      shownRef.current = false;
      const task = (async () => {
        if (selectionHereRef.current) {
          setSnapshot(null);
          await setVisible(false);
        } else {
          const image = await takeSnapshot();
          setSnapshot(image);
          await setVisible(false);
        }
        preHiddenRef.current = true;
      })();
      preHideInFlightRef.current = task;
      try {
        await task;
      } finally {
        if (preHideInFlightRef.current === task) preHideInFlightRef.current = null;
      }
    });
  }, [here]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const sync = async () => {
      if (!shown) {
        // The app selection in the window's own box stands in for the content: no still frame is
        // drawn under it, so none is taken, and the window goes at once (a slow or failing capture
        // must not keep it over the selection).
        if (!here || selectionHereRef.current) {
          if (preHideInFlightRef.current) {
            await preHideInFlightRef.current;
            if (cancelled) return;
          }
          preHiddenRef.current = false;
          setSnapshot(null);
          await setVisible(false);
          return;
        }
        // Already hidden (or being hidden) with a snapshot by prepareOverlayHide before the overlay mounted.
        if (preHideInFlightRef.current) {
          await preHideInFlightRef.current;
          return;
        }
        if (preHiddenRef.current) return;
        // A dialog, a menu or a tab drag: one still frame is taken while the window is still
        // drawn (a hidden window captures blank), then the window hides.
        const image = await takeSnapshot();
        if (cancelled) return;
        setSnapshot(image);
        await setVisible(false);
        return;
      }
      if (preHideInFlightRef.current) {
        await preHideInFlightRef.current;
        if (cancelled || !shownRef.current) return;
      }
      preHiddenRef.current = false;
      await setVisible(true);
      // The selection or a dialog may have opened while the show was in flight: a placement from
      // this older request must not follow it and place the window over them.
      if (cancelled || !shownRef.current) return;
      const rect = currentRect();
      if (rect) await placeRequest(rect);
      // The stage is not drawn (its terminal view is behind another view): the window must not stay where it was.
      else if (inStage) {
        hiddenByStage.current = true;
        await setVisible(false);
      }
      if (!cancelled && shownRef.current) setSnapshot(null);
    };
    sync().catch(() => undefined);
    return () => { cancelled = true; };
  }, [shown, here, inStage, currentRect]);

  // The hosted window follows its box: measured again when the box resizes, when the placement changes
  // (a card move, a divider or edge change), and when the stage is hidden or drawn again.
  useEffect(() => {
    const element = hostElement();
    if (!here || !element || !isTauri()) return;
    // At most one request per frame, measured when the frame comes (a drag fires far more often).
    let frame: number | null = null;
    const place = () => {
      if (frame !== null) return;
      // Covered (a dialog, a tab drag or the app selection): nothing here may place the window
      // or bring it back over them; the show request does that when the cover is gone.
      if (!shownRef.current) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!shownRef.current) return;
        const rect = currentRect();
        if (rect) {
          // The stage is drawn again: the window that was hidden for it comes back in its place.
          if (hiddenByStage.current) {
            hiddenByStage.current = false;
            void setVisible(true).catch(() => undefined);
          }
          placeRequest(rect).catch(() => undefined);
        } else if (inStage) {
          // The stage is not drawn (its terminal view is behind another view): the window must not stay where it was.
          hiddenByStage.current = true;
          void setVisible(false).catch(() => undefined);
        }
      });
    };
    placeHook.current = place;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(element);
    // The stage host's size changes when a card is clamped into it; the content box may keep its size.
    const stage = stageElement?.() ?? null;
    if (stage && stage !== element) observer?.observe(stage);
    window.addEventListener("resize", place);
    place();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      if (frame !== null) window.cancelAnimationFrame(frame);
      placeHook.current = null;
    };
  }, [here, currentRect, hostElement, stageElement, placementKey]);

  return { overlay, covered, snapshot, placeHook };
}
