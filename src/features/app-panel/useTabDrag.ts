import { useEffect, useRef, useState } from "react";
import { dropZoneAt, splitPlacement, type AppEdge, type AppPlacement, type Box } from "./appPlacement";

/** Pointer travel (CSS px) before a press on the app tab counts as a drag onto the stage. */
const TAB_DRAG_PX = 4;

/**
 * A press on the hosted app's tab (or its Add menu row) that travels onto the stage: the drop zones
 * follow the pointer, a release on an edge splits the stage there, Escape or a release off the
 * edges changes nothing.
 */
export function useTabDrag({ stageHost, onPlacementChange, onDragStart }: {
  stageHost: HTMLElement | null;
  onPlacementChange?: (placement: AppPlacement) => void;
  /** Called once the press has travelled far enough to be a drag (optional; no menu to close any more). */
  onDragStart?: () => void;
}) {
  const [tabPress, setTabPress] = useState<{ x: number; y: number } | null>(null);
  const [tabDrag, setTabDrag] = useState(false);
  const [dropZone, setDropZone] = useState<AppEdge | null>(null);
  /** A release after a drag is not a click on the tab; the click handler reads and clears this. */
  const suppressTabClick = useRef(false);

  /** A press starts a possible drag when `eligible` (only the hosted app's tab, with a stage to drop on). */
  const beginTabPress = (event: { clientX: number; clientY: number; button: number }, eligible: boolean) => {
    suppressTabClick.current = false;
    if (!eligible || event.button !== 0) return;
    setTabPress({ x: event.clientX, y: event.clientY });
  };

  // Dragging the hosted app's tab over the stage: the drop zones follow the pointer, a release on an
  // edge splits the stage there, Escape or a release off the edges changes nothing.
  useEffect(() => {
    if (!tabPress || !stageHost) return;
    let dragged = false;
    const boxOf = (): Box => {
      const rect = stageHost.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    };
    const onMove = (event: PointerEvent) => {
      if (!dragged) {
        if (Math.hypot(event.clientX - tabPress.x, event.clientY - tabPress.y) < TAB_DRAG_PX) return;
        dragged = true;
        setTabDrag(true);
        // A row dragged out of a menu leaves the menu; the drop is the only thing left to do.
        onDragStart?.();
      }
      setDropZone(dropZoneAt({ x: event.clientX, y: event.clientY }, boxOf()));
    };
    const finish = () => {
      setTabPress(null);
      setTabDrag(false);
      setDropZone(null);
    };
    const onUp = (event: PointerEvent) => {
      const zone = dragged ? dropZoneAt({ x: event.clientX, y: event.clientY }, boxOf()) : null;
      // A release after a drag is not a tab click.
      if (dragged) suppressTabClick.current = true;
      finish();
      if (zone) onPlacementChange?.(splitPlacement(zone));
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [tabPress, stageHost, onPlacementChange]);

  return { tabDrag, dropZone, beginTabPress, suppressTabClick };
}
