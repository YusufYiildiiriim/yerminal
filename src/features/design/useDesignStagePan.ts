import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

export interface PanOffset {
  x: number;
  y: number;
}

export interface DesignStagePan {
  offset: PanOffset;
  dragging: boolean;
  moved: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  reset: () => void;
}

const ZERO_OFFSET: PanOffset = { x: 0, y: 0 };

/**
 * Tracks drag-to-pan offset for the design stage. Left-button pointer drags
 * accumulate relative to the offset at drag start, and changing `resetKey`
 * (for example, switching the target app) automatically recenters the stage.
 */
export function useDesignStagePan(resetKey?: string | null): DesignStagePan {
  const [offset, setOffset] = useState<PanOffset>(ZERO_OFFSET);
  const [dragging, setDragging] = useState(false);

  const offsetRef = useRef<PanOffset>(ZERO_OFFSET);
  const cleanupRef = useRef<(() => void) | null>(null);
  const prevResetKeyRef = useRef<string | null | undefined>(resetKey);

  const stopDrag = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    setDragging(false);
  }, []);

  const reset = useCallback(() => {
    stopDrag();
    offsetRef.current = ZERO_OFFSET;
    setOffset(ZERO_OFFSET);
  }, [stopDrag]);

  useEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    reset();
  }, [resetKey, reset]);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;

    event.preventDefault();
    cleanupRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    const originX = offsetRef.current.x;
    const originY = offsetRef.current.y;

    setDragging(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const next: PanOffset = {
        x: originX + (moveEvent.clientX - startX),
        y: originY + (moveEvent.clientY - startY),
      };
      offsetRef.current = next;
      setOffset(next);
    };

    const handlePointerEnd = () => {
      stopDrag();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);

    cleanupRef.current = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, [stopDrag]);

  return {
    offset,
    dragging,
    moved: offset.x !== 0 || offset.y !== 0,
    onPointerDown,
    reset,
  };
}
