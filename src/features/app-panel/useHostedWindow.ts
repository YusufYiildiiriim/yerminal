import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { overlapsContent, overlayBoxes } from "./overlayGeometry";
import { toDockRect, type DockRect } from "./dockRect";
import { parseSnapshot } from "./snapshotImage";

/** Dialogs open and close in bursts; this keeps the overlay check off the hot path of terminal output. */
const OVERLAY_CHECK_DELAY_MS = 50;

/**
 * Numbers placement requests upward so the backend can drop one that arrives late. Starts at the
 * clock so a reloaded page still counts higher than the numbers the backend saw before.
 */
let placeSeq = Date.now();
const placeRequest = (rect: DockRect) => invoke("app_panel_place", { rect, seq: ++placeSeq });

/**
 * The hosted native window and its still frame: it is placed over its box, hidden while a dialog or a
 * tab drag covers the box, and hidden while the stage is not drawn. Returns what the dock renders.
 */
export function useHostedWindow({ visibleHere, inStage, tabDrag, selection, width, placementKey, hostElement, stageElement, currentRect }: {
  visibleHere: boolean;
  inStage: boolean;
  tabDrag: boolean;
  /** The app selection is drawn over the content: the window hides and a still frame stands in. */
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
  /** The window is hidden because the stage is not drawn; it is shown again when the stage is drawn. */
  const hiddenByStage = useRef(false);
  /** Whether the window should be visible right now; placement and re-show are skipped while it is covered. */
  const shownRef = useRef(false);
  /** Measures and places the window now (the stage slot calls it while a card or divider moves). */
  const placeHook = useRef<(() => void) | null>(null);
  /** Dialogs, menus, a tab drag and the app selection cover the window: it is hidden and a still frame stands in. */
  const covered = overlay || tabDrag || Boolean(selection);

  const shown = visibleHere && !covered;
  shownRef.current = shown;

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
        // The frame is wanted while the window is still visible, but the window must not wait for
        // it: the hide goes out at once, and the still frame stands in when the capture returns.
        const frame = visibleHere
          ? invoke<unknown>("app_panel_snapshot").then(parseSnapshot).catch(() => null)
          : null;
        await invoke("app_panel_set_visible", { visible: false });
        if (cancelled) return;
        setSnapshot(frame === null ? null : await frame);
        return;
      }
      await invoke("app_panel_set_visible", { visible: true });
      // The selection or a dialog may have opened while the show was in flight: a placement from
      // this older request must not follow it and place the window over them.
      if (cancelled) return;
      const rect = currentRect();
      if (rect) await placeRequest(rect);
      // The stage is not drawn (its terminal view is behind another view): the window must not stay where it was.
      else if (inStage) {
        hiddenByStage.current = true;
        await invoke("app_panel_set_visible", { visible: false });
      }
      if (!cancelled) setSnapshot(null);
    };
    sync().catch(() => undefined);
    return () => { cancelled = true; };
  }, [shown, visibleHere, inStage, currentRect]);

  // The hosted window follows its box: measured again when the box resizes, when the placement changes
  // (a card move, a divider or edge change), and when the stage is hidden or drawn again.
  useEffect(() => {
    const element = hostElement();
    if (!visibleHere || !element || !isTauri()) return;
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
            void invoke("app_panel_set_visible", { visible: true }).catch(() => undefined);
          }
          placeRequest(rect).catch(() => undefined);
        } else if (inStage) {
          // The stage is not drawn (its terminal view is behind another view): the window must not stay where it was.
          hiddenByStage.current = true;
          void invoke("app_panel_set_visible", { visible: false }).catch(() => undefined);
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
  }, [visibleHere, currentRect, hostElement, stageElement, placementKey]);

  return { overlay, covered, snapshot, placeHook };
}
