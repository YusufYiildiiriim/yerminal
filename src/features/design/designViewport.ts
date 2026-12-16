/**
 * Pure helpers of the design stage view: target size presets, zoom, fit and resize arithmetic,
 * and which pointer gesture moves or resizes instead of marking. Sizes are CSS pixels.
 */

export interface Size { w: number; h: number }
export interface Offset { x: number; y: number }
export type ResizeEdge = "right" | "bottom" | "corner";
export type DragKind = "pan" | "resize";

export interface DesignPreset { id: "fill" | "phone" | "tablet" | "desktop"; label: string; size: Size | null }

/** Fill uses the whole stage; the others give the target a real device size. */
export const DESIGN_PRESETS: readonly DesignPreset[] = [
  { id: "fill", label: "Fill", size: null },
  { id: "phone", label: "Phone 390×844", size: { w: 390, h: 844 } },
  { id: "tablet", label: "Tablet 820×1180", size: { w: 820, h: 1180 } },
  { id: "desktop", label: "Desktop 1280×800", size: { w: 1280, h: 800 } },
];

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const MIN_SIZE: Size = { w: 160, h: 120 };
export const MAX_SIZE = 4000;
const WHEEL_STEP = 1.1;

/** The preset a size matches, or `custom` for a size set by hand. */
export function presetOf(size: Size | null): DesignPreset["id"] | "custom" {
  const found = DESIGN_PRESETS.find((p) => (p.size === null ? size === null : size !== null && p.size.w === size.w && p.size.h === size.h));
  return found ? found.id : "custom";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, round2(zoom)));
}

/** Ctrl+wheel: up (negative delta) zooms in one step, down zooms out. */
export function wheelZoom(zoom: number, deltaY: number): number {
  if (deltaY === 0) return clampZoom(zoom);
  return clampZoom(deltaY < 0 ? zoom * WHEEL_STEP : zoom / WHEEL_STEP);
}

/** The zoom that shows the whole target in the stage (it may enlarge a small target). */
export function fitZoom(stage: Size, box: Size): number {
  if (stage.w <= 0 || stage.h <= 0 || box.w <= 0 || box.h <= 0) return 1;
  return clampZoom(Math.floor(Math.min(stage.w / box.w, stage.h / box.h) * 100) / 100);
}

/** The target size after dragging `edge` by `delta` screen pixels at `zoom`. */
export function resizedSize(start: Size, delta: Offset, zoom: number, edge: ResizeEdge): Size {
  const z = zoom > 0 ? zoom : 1;
  const clamp = (n: number, min: number) => Math.min(MAX_SIZE, Math.max(min, Math.round(n)));
  return {
    w: edge === "bottom" ? start.w : clamp(start.w + delta.x / z, MIN_SIZE.w),
    h: edge === "right" ? start.h : clamp(start.h + delta.y / z, MIN_SIZE.h),
  };
}

/**
 * Space+left or a middle-button drag moves the stage, Space+right drag resizes the target; other
 * drags mark. Alt is never used: Windows window tools (AltSnap, AltDrag) take Alt+drag first.
 */
export function dragKindOf(event: { button: number }, spaceHeld: boolean): DragKind | null {
  if (event.button === 1 || (event.button === 0 && spaceHeld)) return "pan";
  if (event.button === 2 && spaceHeld) return "resize";
  return null;
}
