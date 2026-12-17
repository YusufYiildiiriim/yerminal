/** Shapes of the design core (snake_case JSON, see `src-tauri/src/design/model.rs`). */
export interface Rect01 { x: number; y: number; w: number; h: number }
export type ColorProp = "fg" | "bg" | "border";
export type AlignKind = "left" | "right" | "top" | "bottom" | "center_h" | "center_v";
export type Shape = "rect" | "arrow" | "line" | "path";
export type ItemStatus = "open" | "done";
export type RoundStatus = "open" | "resolved" | "approved";

export type Op =
  | { op: "move"; dx: number; dy: number }
  | { op: "resize"; dw: number; dh: number }
  | { op: "color"; prop: ColorProp; from?: string; to: string }
  | { op: "text"; from: string; to: string }
  | { op: "align"; els: string[]; align: AlignKind; gap?: number }
  | { op: "draw"; shape: Shape; points: [number, number][] }
  | { op: "comment" }
  /** A request to redesign the whole screen: `comment` says how; no `el` and no `area`. */
  | { op: "redesign" }
  /** A problem a still frame cannot show: `comment` says what happens, the rest when and how. */
  | { op: "behavior"; trigger?: string; steps?: string; expected?: string };

interface ItemBase {
  id: string;
  el?: string;
  area?: Rect01;
  label?: string;
  comment?: string;
  /** A named part without an element id: `window:<name>`, `tab:<name>` or `emulator:<name>`. */
  part?: string;
  status?: ItemStatus;
}
export type Item = ItemBase & Op;
/** An item as the form hands it over: the layer gives it its id. */
export type Draft = Omit<ItemBase, "id"> & { id?: string } & Op;

export interface Target {
  app_id: string;
  app_name: string;
  title: string;
  kind: "builtin" | "custom" | "web";
  /** The page of a web target (the core requires it for `kind: "web"`). */
  url?: string;
  window: { width: number; height: number };
}

/**
 * What the design area shows: an app of the dock (`appId`), a program the agent had Yerminal start
 * (`appId` with `launched`, hosted like an app), or a web page the area shows itself (`url`).
 */
export interface DesignTarget { appId?: string; url?: string; launched?: boolean; name?: string }

/** The `target` of a `design-open` event, as the core sends it. */
export interface OpenTargetPayload { app_id?: string; url?: string; name?: string; launched?: boolean }

/** Reads the target of a `design-open` event; null when it names none. */
export function targetOf(goal: OpenTargetPayload | null | undefined): DesignTarget | null {
  if (!goal) return null;
  if (goal.url) return { url: goal.url };
  if (!goal.app_id) return null;
  return goal.launched ? { appId: goal.app_id, launched: true, name: goal.name || goal.app_id } : { appId: goal.app_id };
}

/** A short name for a page: its host, or the address itself when it cannot be read. */
export function hostOf(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}

export interface Round {
  n: number;
  status: RoundStatus;
  items: Item[];
  note?: string;
  created_at?: string;
  resolved_at?: string | null;
  target?: { app_id?: string | null; app_name?: string | null; title?: string | null } | null;
}

export interface NotifyOutcome { notified: boolean; reason: string }
export interface Submitted { round: Round; notify: NotifyOutcome }
export interface DesignSession { project_key: string; root: string }

/** What a bridge `design_highlight` asks the layer to show. */
export interface Highlight { el?: string | null; area?: Rect01 | null; label?: string | null }

export const MAX_POINTS = 200;
export const MAX_ITEMS = 50;

export const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** The box two corners span, as fractions. */
export function rectOf(a: [number, number], b: [number, number]): Rect01 {
  const x = clamp01(Math.min(a[0], b[0]));
  const y = clamp01(Math.min(a[1], b[1]));
  return { x, y, w: clamp01(Math.max(a[0], b[0])) - x, h: clamp01(Math.max(a[1], b[1])) - y };
}

/** Keeps a freehand line within the core's point limit (always keeps the first and last point). */
export function decimate(points: [number, number][], max = MAX_POINTS): [number, number][] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

export const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);
export const isElementId = (v: string) => /^E\d{1,11}$/.test(v);

const SHAPE_NAME: Record<Shape, string> = { rect: "Box", arrow: "Arrow", line: "Line", path: "Drawing" };

/** One short line for the list. */
export function describe(item: Item): string {
  switch (item.op) {
    case "move": return `Move ${item.dx}, ${item.dy} px`;
    case "resize": return `Resize ${item.dw}, ${item.dh} px`;
    case "color": return `Color ${item.prop}: ${item.from ?? "?"} to ${item.to}`;
    case "text": return `Text: "${item.from}" to "${item.to}"`;
    case "align": return `Align ${item.align.replace("_", " ")} ${item.els.join(", ")}${item.gap !== undefined ? ` (gap ${item.gap})` : ""}`;
    case "draw": return SHAPE_NAME[item.shape];
    case "comment": return "Comment";
    case "redesign": return "Redesign the whole screen";
    case "behavior": return item.trigger ? `Behavior: ${item.trigger}` : "Behavior";
  }
}

/** Replaces an item with the same id, keeping its place. */
export function replaceItem(items: Item[], next: Item): Item[] {
  return items.map((item) => (item.id === next.id ? next : item));
}

/** The first `iN` id not used yet. */
export function nextId(items: readonly Item[]): string {
  let n = items.length + 1;
  while (items.some((item) => item.id === `i${n}`)) n += 1;
  return `i${n}`;
}
