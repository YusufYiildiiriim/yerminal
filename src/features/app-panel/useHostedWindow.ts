import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { overlapsContent, overlayBoxes } from "./overlayGeometry";
import { toDockRect, type DockRect } from "./dockRect";
import { parseSnapshot, type SnapshotImage } from "./snapshotImage";

/** Dialogs open and close in bursts; this keeps the overlay check off the hot path of terminal output. */
const OVERLAY_CHECK_DELAY_MS = 50;

/**
 * Numbers placement and hide/show requests upward so the backend can drop one that arrives late
 * (the commands run on separate threads). Starts at the clock so a reloaded page still counts
 * higher than the numbers the backend saw before.
 */
let requestSeq = Date.now();
const placeRequest = (rect: DockRect) => invoke("app_panel_place", { rect, seq: ++requestSeq });
/** A show sent before the app selection opened must not land after its hide and bring the window back. */
const setVisible = (visible: boolean) => invoke("app_panel_set_visible", { visible, seq: ++requestSeq });

/**
 * The hosted native window and its still frame: it is placed over its box, hidden while a dialog or a
 * tab drag covers the box, and hidden while the stage is not drawn. Returns what the dock renders.
 */
export function useHostedWindow({ visibleHere, parked = false, inStage, tabDrag, selection, design = false, width, placementKey, hostElement, stageElement, currentRect }: {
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
  /** Design mode is drawn over the content: the window hides and its still frame stays under the layer. */
  design?: boolean;
  width: number;
  /** The stage host while the app is in it: a card clamped by a shrinking stage moves without resizing the content. */
  stageElement?: () => HTMLElement | null;
  placementKey: string;
  hostElement: () => HTMLElement | null;
  currentRect: () => DockRect | null;
}) {
  const [overlay, setOverlay] = useState(false);
  const [snapshot, setSnapshot] = useState<SnapshotImage | null>(null);
  /** The window is hidden because the stage is not drawn; it is shown again when the stage is drawn. */
  const hiddenByStage = useRef(false);
  /** Whether the window should be visible right now; placement and re-show are skipped while it is covered. */
  const shownRef = useRef(false);
  /** Measures and places the window now (the stage slot calls it while a card or divider moves). */
  const placeHook = useRef<(() => void) | null>(null);
  /** Dialogs, menus, a tab drag and the app selection cover the window: it is hidden and a still frame stands in. */
  const covered = overlay || tabDrag || Boolean(selection) || design;

  /** The window may be drawn here: its dock or stage box is there and the window is this workspace's. */
  const here = visibleHere && !parked;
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
    if (!isTauri()) return;
    let cancelled = false;
    const sync = async () => {
      if (!shown) {
        // The app selection in the window's own box stands in for the content: no still frame is
        // drawn under it, so none is taken, and the window goes at once (a slow or failing capture
        // must not keep it over the selection).
        if (!here || selectionHereRef.current) {
          setSnapshot(null);
          await setVisible(false);
          return;
        }
        // A dialog, a menu or a tab drag: one still frame is taken while the window is still
        // drawn (a hidden window captures blank), then the window hides.
        let image: SnapshotImage | null = null;
        try {
          image = parseSnapshot(await invoke<unknown>("app_panel_snapshot"));
        } catch {
          image = null;
        }
        if (cancelled) return;
        setSnapshot(image);
        await setVisible(false);
        return;
      }
      await setVisible(true);
      // The selection or a dialog may have opened while the show was in flight: a placement from
      // this older request must not follow it and place the window over them.
      if (cancelled) return;
      const rect = currentRect();
      if (rect) await placeRequest(rect);
      // The stage is not drawn (its terminal view is behind another view): the window must not stay where it was.
      else if (inStage) {
        hiddenByStage.current = true;
        await setVisible(false);
      }
      if (!cancelled) setSnapshot(null);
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
