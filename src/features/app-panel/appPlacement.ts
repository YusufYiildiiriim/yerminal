/**
 * Where the hosted app is shown. The panel is the right dock; the other modes put the app in the
 * center stage (beside the terminals, over them, or as a floating card). Pure: no DOM, no storage.
 */
export type AppEdge = "left" | "right" | "top" | "bottom";
export type TerminalLayoutKind = "tiled" | "floating";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AppPlacement =
  | { mode: "panel" }
  | { mode: "split"; edge: AppEdge; ratio: number }
  /** back: the placement before the full stage (a split or a free card; the panel when absent). */
  | { mode: "full"; back?: AppPlacement }
  | { mode: "free"; rect: Box };

export type PlacementOptionId = "panel" | "split-right" | "split-bottom" | "full" | "free";

export interface PlacementOption {
  id: PlacementOptionId;
  label: string;
  disabled: boolean;
}

/** Share of the split the app takes when nothing else is known. */
export const SPLIT_RATIO_DEFAULT = 0.5;
export const SPLIT_RATIO_MIN = 0.2;
export const SPLIT_RATIO_MAX = 0.8;
/** Width of the divider between the terminal area and the app slot. */
export const DIVIDER_PX = 6;
/** Smallest app slot and smallest terminal area along a split axis. */
export const MIN_SLOT_PX = 240;
export const MIN_TERMINAL_PX = 240;
/** A pointer within this share of a stage side (measured in that side's dimension) gives that side's drop zone. */
export const DROP_EDGE_FRACTION = 0.25;
export const FREE_MIN_WIDTH = 240;
export const FREE_MIN_HEIGHT = 160;
/** Pixels one arrow key moves the free card, or resizes it with Shift. */
export const FREE_KEY_STEP = 8;
/** A free card handle: the edges that move (n, s, e, w) and the corners. */
export type FreeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const EDGES: readonly AppEdge[] = ["left", "right", "top", "bottom"];

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_RATIO_DEFAULT;
  return clamp(ratio, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX);
}

function contains(stage: Box, point: { x: number; y: number }): boolean {
  return point.x >= stage.x && point.x <= stage.x + stage.width && point.y >= stage.y && point.y <= stage.y + stage.height;
}

/** The stage edge a pointer is close to, or null in the middle or outside the stage. The nearer edge wins a corner. */
export function dropZoneAt(point: { x: number; y: number }, stage: Box): AppEdge | null {
  if (!contains(stage, point)) return null;
  const distances: [AppEdge, number][] = [
    ["left", (point.x - stage.x) / stage.width],
    ["right", (stage.x + stage.width - point.x) / stage.width],
    ["top", (point.y - stage.y) / stage.height],
    ["bottom", (stage.y + stage.height - point.y) / stage.height],
  ];
  let best: [AppEdge, number] | null = null;
  for (const entry of distances) {
    if (entry[1] <= DROP_EDGE_FRACTION && (best === null || entry[1] < best[1])) best = entry;
  }
  return best ? best[0] : null;
}

export function splitPlacement(edge: AppEdge, ratio: number = SPLIT_RATIO_DEFAULT): AppPlacement {
  return { mode: "split", edge, ratio: clampRatio(ratio) };
}

export function dropPlacement(point: { x: number; y: number }, stage: Box): AppPlacement | null {
  const edge = dropZoneAt(point, stage);
  return edge ? splitPlacement(edge) : null;
}

function isHorizontal(edge: AppEdge): boolean {
  return edge === "left" || edge === "right";
}

/**
 * Splits the stage into the terminal area, the divider and the app slot. The app side takes
 * `ratio` of the room (the stage minus the divider), kept between the minimum sizes when both fit;
 * a stage too narrow for both minimums is split by the ratio alone.
 */
export function splitGeometry(stage: Box, edge: AppEdge, ratio: number): { app: Box; terminal: Box; divider: Box } {
  const horizontal = isHorizontal(edge);
  const axisLength = horizontal ? stage.width : stage.height;
  const room = Math.max(0, axisLength - DIVIDER_PX);
  let appSize = Math.round(room * clampRatio(ratio));
  if (room >= MIN_SLOT_PX + MIN_TERMINAL_PX) {
    appSize = Math.min(Math.max(appSize, MIN_SLOT_PX), room - MIN_TERMINAL_PX);
  }
  const terminalSize = room - appSize;
  const box = (offset: number, size: number): Box => horizontal
    ? { x: stage.x + offset, y: stage.y, width: size, height: stage.height }
    : { x: stage.x, y: stage.y + offset, width: stage.width, height: size };
  // The app sits on the edge it is split from; the terminal area takes the other side.
  if (edge === "right" || edge === "bottom") {
    return {
      terminal: box(0, terminalSize),
      divider: box(terminalSize, DIVIDER_PX),
      app: box(terminalSize + DIVIDER_PX, appSize),
    };
  }
  return {
    app: box(0, appSize),
    divider: box(appSize, DIVIDER_PX),
    terminal: box(appSize + DIVIDER_PX, terminalSize),
  };
}

/** The app share of the split for a divider pointer position along the split axis (x or y). */
export function ratioFromPointer(stage: Box, edge: AppEdge, pointer: number): number {
  const horizontal = isHorizontal(edge);
  const axisLength = horizontal ? stage.width : stage.height;
  const room = Math.max(0, axisLength - DIVIDER_PX);
  const half = DIVIDER_PX / 2;
  const appSize = edge === "right" || edge === "bottom"
    ? (horizontal ? stage.x + stage.width : stage.y + stage.height) - pointer - half
    : pointer - (horizontal ? stage.x : stage.y) - half;
  return room > 0 ? clampRatio(appSize / room) : SPLIT_RATIO_DEFAULT;
}

/**
 * The share of the split the stage can really show: the app and the terminal area keep their minimums
 * where the room allows (the CSS caps use the same rule), so the ratio is held inside that range.
 */
export function fitRatio(ratio: number, stage: Box, edge: AppEdge): number {
  const room = Math.max(0, (isHorizontal(edge) ? stage.width : stage.height) - DIVIDER_PX);
  const clamped = clampRatio(ratio);
  if (room <= 0) return clamped;
  const minimum = Math.min(MIN_SLOT_PX, room / 2) / room;
  return clamp(clamped, minimum, 1 - minimum);
}

/** Keeps a free card inside the stage (coordinates relative to the stage), within its minimum and maximum size. */
export function clampFreeRect(rect: Box, stage: Box): Box {
  const width = clamp(rect.width, Math.min(FREE_MIN_WIDTH, stage.width), stage.width);
  const height = clamp(rect.height, Math.min(FREE_MIN_HEIGHT, stage.height), stage.height);
  return {
    x: clamp(rect.x, 0, stage.width - width),
    y: clamp(rect.y, 0, stage.height - height),
    width,
    height,
  };
}

/**
 * The inline box of a free card. Its size is capped to the stage and its position is kept inside the
 * stage by CSS, so a stage that shrinks after the card was placed does not push the card out of it.
 */
export function freeCardStyle(rect: Box): { left: string; top: string; width: string; height: string } {
  const width = `min(${rect.width}px, 100%)`;
  const height = `min(${rect.height}px, 100%)`;
  return {
    left: `clamp(0px, ${rect.x}px, calc(100% - ${width}))`,
    top: `clamp(0px, ${rect.y}px, calc(100% - ${height}))`,
    width,
    height,
  };
}

/** Where a free card starts: 40 percent of the stage width, half its height, top right with a 16 px margin. */
export function defaultFreeRect(stage: Box): Box {
  const width = Math.max(FREE_MIN_WIDTH, Math.round(stage.width * 0.4));
  const height = Math.max(FREE_MIN_HEIGHT, Math.round(stage.height * 0.5));
  return clampFreeRect({ x: stage.width - width - 16, y: 16, width, height }, stage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBox(value: unknown): value is Box {
  if (!isRecord(value)) return false;
  const { x, y, width, height } = value;
  return [x, y, width, height].every((part) => typeof part === "number" && Number.isFinite(part)) && (width as number) > 0 && (height as number) > 0;
}

/**
 * Reads a stored placement. Anything unknown or broken is the panel; a broken ratio keeps the
 * edge and takes the default ratio. The stored free rect is kept as it was saved (it is clamped
 * against the stage when it is drawn).
 */
export function parsePlacement(raw: unknown): AppPlacement {
  if (!isRecord(raw)) return { mode: "panel" };
  if (raw.mode === "split") {
    if (typeof raw.edge !== "string" || !(EDGES as readonly string[]).includes(raw.edge)) return { mode: "panel" };
    return splitPlacement(raw.edge as AppEdge, typeof raw.ratio === "number" ? raw.ratio : Number.NaN);
  }
  if (raw.mode === "full") {
    const back = raw.back === undefined ? undefined : parsePlacement(raw.back);
    return back && (back.mode === "split" || back.mode === "free") ? { mode: "full", back } : { mode: "full" };
  }
  if (raw.mode === "free") {
    return isBox(raw.rect) ? { mode: "free", rect: { x: raw.rect.x, y: raw.rect.y, width: raw.rect.width, height: raw.rect.height } } : { mode: "panel" };
  }
  return { mode: "panel" };
}

/**
 * The placement that is actually shown. A free card needs the free terminal layout; in the tiled
 * layout it shows as the full stage. The stored value is not changed, so it returns with the layout.
 */
export function effectivePlacement(stored: AppPlacement, layout: TerminalLayoutKind): AppPlacement {
  // The card is remembered as the back of the full stage, so Back to terminals can return to it.
  if (stored.mode === "free" && layout !== "floating") return { mode: "full", back: stored };
  return stored;
}

export function placementMenuOptions(layout: TerminalLayoutKind): PlacementOption[] {
  return [
    { id: "panel", label: "Panel", disabled: false },
    { id: "split-right", label: "Split right", disabled: false },
    { id: "split-bottom", label: "Split below", disabled: false },
    { id: "full", label: "Full stage", disabled: false },
    { id: "free", label: "Free", disabled: layout !== "floating" },
  ];
}

/** The placement the full stage remembers: the current one, unless it is the panel (then nothing is remembered). */
export function fullPlacement(from: AppPlacement): AppPlacement {
  if (from.mode === "full") return from;
  return from.mode === "panel" ? { mode: "full" } : { mode: "full", back: from };
}

/**
 * Where Back to terminals goes: the placement before the full stage, or the panel. A free card
 * cannot be shown in the tiled layout, so it returns as the split on the right.
 */
export function backFromFull(placement: AppPlacement, layout: TerminalLayoutKind): AppPlacement {
  if (placement.mode !== "full") return placement;
  const back = placement.back ?? { mode: "panel" as const };
  if (back.mode === "free" && layout !== "floating") return splitPlacement("right");
  return back;
}

/** The placement a menu choice gives; the current one is what the full stage remembers. */
export function placementForOption(id: PlacementOptionId, stage: Box, current: AppPlacement = { mode: "panel" }): AppPlacement {
  switch (id) {
    case "panel": return { mode: "panel" };
    case "split-right": return splitPlacement("right");
    case "split-bottom": return splitPlacement("bottom");
    case "full": return fullPlacement(current);
    case "free": return { mode: "free", rect: defaultFreeRect(stage) };
  }
}

/**
 * One axis of a free card resize. The side that does not move stays where it is; the size is kept
 * within the minimum and the stage, and the card moves back inside the stage when it hits the edge.
 */
function resizeAxis(start: number, size: number, delta: number, movesLow: boolean, movesHigh: boolean, min: number, limit: number): { start: number; size: number } {
  const requested = size + (movesHigh ? delta : movesLow ? -delta : 0);
  const next = clamp(requested, min, limit);
  const anchor = start + size;
  const position = movesLow ? anchor - next : start;
  return { start: clamp(position, 0, limit - next), size: next };
}

/** A free card resized from one handle by a pointer move of (dx, dy) CSS pixels, kept inside the stage. */
export function resizeFreeRect(rect: Box, handle: FreeHandle, dx: number, dy: number, stage: Box): Box {
  const horizontal = resizeAxis(rect.x, rect.width, dx, handle.includes("w"), handle.includes("e"), Math.min(FREE_MIN_WIDTH, stage.width), stage.width);
  const vertical = resizeAxis(rect.y, rect.height, dy, handle.includes("n"), handle.includes("s"), Math.min(FREE_MIN_HEIGHT, stage.height), stage.height);
  return { x: horizontal.start, y: vertical.start, width: horizontal.size, height: vertical.size };
}
