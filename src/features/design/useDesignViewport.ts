import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type React from "react";
import {
  DESIGN_PRESETS,
  clampZoom,
  dragKindOf,
  fitZoom,
  resizedSize,
  wheelZoom,
  type DesignPreset,
  type DragKind,
  type Offset,
  type ResizeEdge,
  type Size,
} from "./designViewport";

export interface DesignViewport {
  /** Stage offset (CSS pixels) of the moved view. */
  offset: Offset;
  zoom: number;
  /** The target's own size; null fills the stage. */
  size: Size | null;
  dragging: DragKind | null;
  /** True when the view is not at its default (offset 0, zoom 1). */
  moved: boolean;
  /** Space is held over the stage: drags move (left) or resize (right) instead of marking. */
  spaceHeld: boolean;
  /** Stage capture listener: Space and middle-button drags move or resize instead of marking. */
  onPointerDownCapture: (event: React.PointerEvent<HTMLElement>) => void;
  onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
  /** A drag on one of the target's resize handles. */
  startResize: (edge: ResizeEdge, event: React.PointerEvent<HTMLElement>) => void;
  setPreset: (id: DesignPreset["id"]) => void;
  setZoom: (zoom: number) => void;
  fit: () => void;
  reset: () => void;
}

const ZERO: Offset = { x: 0, y: 0 };

function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/**
 * The view of the design stage: Space+left or a middle-button drag moves it, Space+right drag or
 * the target's handles resize the target itself (Alt is left to Windows window tools), Ctrl+wheel
 * zooms, Fit shows the whole target. The
 * target size is real (the hosted window or page gets that size); zoom only scales the view.
 * `onResizeEnd` runs when a resize is released (the host takes a new frame then). Changing
 * `resetKey` (another target) brings the view back to its default.
 */
export function useDesignViewport({ stage, box, resetKey, onResizeEnd }: {
  stage: RefObject<HTMLElement | null>;
  box: RefObject<HTMLElement | null>;
  resetKey?: string | null;
  onResizeEnd?: (size: Size | null) => void;
}): DesignViewport {
  const [offset, setOffset] = useState<Offset>(ZERO);
  const [zoom, setZoomState] = useState(1);
  const [size, setSizeState] = useState<Size | null>(null);
  const [dragging, setDragging] = useState<DragKind | null>(null);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const space = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const over = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  const resizeEnd = useRef(onResizeEnd);
  resizeEnd.current = onResizeEnd;

  const stop = useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
    setDragging(null);
  }, []);

  const reset = useCallback(() => {
    stop();
    setOffset(ZERO);
    setZoomState(1);
  }, [stop]);

  const prevKey = useRef(resetKey);
  useEffect(() => {
    if (prevKey.current === resetKey) return;
    prevKey.current = resetKey;
    reset();
  }, [resetKey, reset]);

  useEffect(() => () => { cleanup.current?.(); cleanup.current = null; }, []);

  // Space held while the pointer is over the stage (and not typing) is the view key, like design
  // tools do: its default (scrolling, pressing a focused button) is stopped there only.
  useEffect(() => {
    const el = stage.current;
    const set = (held: boolean) => { space.current = held; setSpaceHeld(held); };
    const enter = () => { over.current = true; };
    const leave = () => { over.current = false; };
    const down = (event: KeyboardEvent) => {
      if (event.code !== "Space" || editable(event.target) || (!over.current && !space.current)) return;
      event.preventDefault();
      if (!space.current) set(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !space.current) return;
      event.preventDefault();
      set(false);
    };
    const blur = () => { if (space.current) set(false); };
    el?.addEventListener("pointerenter", enter);
    el?.addEventListener("pointerleave", leave);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      el?.removeEventListener("pointerenter", enter);
      el?.removeEventListener("pointerleave", leave);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [stage]);

  // Ctrl+wheel zooms; a native listener, because React's wheel listener is passive and cannot stop the page zoom.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setZoomState((z) => wheelZoom(z, event.deltaY));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [stage]);

  const boxSize = (): Size => sizeRef.current ?? { w: box.current?.offsetWidth || 0, h: box.current?.offsetHeight || 0 };

  const drag = useCallback((kind: DragKind, edge: ResizeEdge, event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    cleanup.current?.();
    const start = { x: event.clientX, y: event.clientY };
    const fromOffset = offsetRef.current;
    const fromSize = boxSize();
    const z = zoomRef.current;
    setDragging(kind);
    const move = (e: PointerEvent) => {
      const delta = { x: e.clientX - start.x, y: e.clientY - start.y };
      if (kind === "pan") setOffset({ x: fromOffset.x + delta.x, y: fromOffset.y + delta.y });
      else if (fromSize.w > 0 && fromSize.h > 0) setSizeState(resizedSize(fromSize, delta, z, edge));
    };
    const end = () => {
      stop();
      if (kind === "resize") resizeEnd.current?.(sizeRef.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [stop]);

  const onPointerDownCapture = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const kind = dragKindOf(event, space.current);
    if (kind) drag(kind, "corner", event);
  }, [drag]);

  const onContextMenu = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (space.current) event.preventDefault();
  }, []);

  const startResize = useCallback((edge: ResizeEdge, event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    drag("resize", edge, event);
  }, [drag]);

  const setPreset = useCallback((id: DesignPreset["id"]) => {
    const next = DESIGN_PRESETS.find((p) => p.id === id)?.size ?? null;
    setSizeState(next);
    setOffset(ZERO);
    resizeEnd.current?.(next);
  }, []);

  const setZoom = useCallback((next: number) => setZoomState(clampZoom(next)), []);

  const fit = useCallback(() => {
    const el = stage.current;
    const target = boxSize();
    setOffset(ZERO);
    setZoomState(el ? fitZoom({ w: el.clientWidth, h: el.clientHeight }, target) : 1);
  }, [stage]);

  return {
    offset,
    zoom,
    size,
    dragging,
    moved: offset.x !== 0 || offset.y !== 0 || zoom !== 1,
    spaceHeld,
    onPointerDownCapture,
    onContextMenu,
    startResize,
    setPreset,
    setZoom,
    fit,
    reset,
  };
}
