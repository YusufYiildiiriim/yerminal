import { useRef, useState, type PointerEvent } from "react";
import { clamp01, decimate, rectOf, type Highlight, type Item, type Rect01, type Shape } from "./designTypes";
import type { Ghost, Tool } from "./DesignItemForm";

type Point = [number, number];

/** A finished mark on the frame; the layer decides what to do with it. */
export type Mark = { kind: "area"; area: Rect01 } | { kind: "draw"; shape: Shape; points: Point[] } | { kind: "click"; point: Point };

const TINY = 0.008;

function pathOf(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p[0]} ${p[1]}`).join(" ");
}

function Drawn({ shape, points }: { shape: Shape; points: Point[] }) {
  if (points.length < 2) return null;
  const [a, b] = [points[0], points[points.length - 1]];
  if (shape === "rect") { const r = rectOf(a, b); return <rect x={r.x} y={r.y} width={r.w} height={r.h} />; }
  if (shape === "path") return <path d={pathOf(points)} fill="none" />;
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const head = shape === "arrow"
    ? [0.5, -0.5].map((turn) => `M${b[0]} ${b[1]} L${b[0] - 0.03 * Math.cos(angle + turn)} ${b[1] - 0.03 * Math.sin(angle + turn)}`).join(" ")
    : "";
  return <path d={`M${a[0]} ${a[1]} L${b[0]} ${b[1]} ${head}`} fill="none" />;
}

/**
 * The drawing area over the frozen frame. Positions are fractions (0..1) of this box, so a request
 * means the same thing at any window size. It reports finished marks; it keeps no requests itself.
 */
export function DesignSurface({ tool, shape, items, area, ghost, highlight, onMark, onGhost }: {
  tool: Tool;
  shape: Shape;
  items: Item[];
  /** Area of the request being filled in (the ghost starts there). */
  area?: Rect01;
  ghost: Ghost;
  highlight: Highlight | null;
  onMark: (mark: Mark, size: { width: number; height: number }) => void;
  onGhost: (next: Ghost) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Point[] | null>(null);
  const grab = useRef<{ kind: "ghost"; at: Point; from: Ghost } | null>(null);
  const interacting = tool === "interact";

  // The frame's own size in device pixels: the layout size, which the stage zoom does not change
  // (the drawn box falls back to it where there is no layout, e.g. tests).
  const size = () => {
    const el = box.current;
    const rect = el?.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = el?.offsetWidth || rect?.width || 1;
    const height = el?.offsetHeight || rect?.height || 1;
    return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
  };
  const at = (event: PointerEvent): Point => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return [0, 0];
    return [clamp01((event.clientX - rect.left) / rect.width), clamp01((event.clientY - rect.top) / rect.height)];
  };

  const down = (event: PointerEvent) => {
    if (interacting || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setLive([at(event)]);
  };
  const moveTo = (event: PointerEvent) => {
    if (interacting) return;
    const g = grab.current;
    if (g) {
      const now = at(event);
      const { width, height } = size();
      const delta = { x: Math.round((now[0] - g.at[0]) * width), y: Math.round((now[1] - g.at[1]) * height) };
      onGhost(tool === "resize" ? { ...g.from, dw: g.from.dw + delta.x, dh: g.from.dh + delta.y } : { ...g.from, dx: g.from.dx + delta.x, dy: g.from.dy + delta.y });
      return;
    }
    setLive((points) => (points ? (tool === "draw" && shape === "path" ? [...points, at(event)] : [points[0], at(event)]) : points));
  };
  const up = () => {
    if (interacting) { grab.current = null; setLive(null); return; }
    if (grab.current) { grab.current = null; return; }
    const points = live;
    setLive(null);
    if (!points) return;
    const last = points[points.length - 1];
    const small = points.length < 2 || (Math.abs(last[0] - points[0][0]) < TINY && Math.abs(last[1] - points[0][1]) < TINY);
    if (tool === "draw") {
      if (!small) onMark({ kind: "draw", shape, points: decimate(points) }, size());
    } else if (small) {
      onMark({ kind: "click", point: points[0] }, size());
    } else {
      onMark({ kind: "area", area: rectOf(points[0], last) }, size());
    }
  };

  const grabGhost = (event: PointerEvent) => {
    if (interacting) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    grab.current = { kind: "ghost", at: at(event), from: ghost };
  };

  const ghostRect = !interacting && area && (tool === "move" || tool === "resize")
    ? (() => {
      const { width, height } = size();
      return { x: area.x + ghost.dx / width, y: area.y + ghost.dy / height, w: Math.max(0.005, area.w + ghost.dw / width), h: Math.max(0.005, area.h + ghost.dh / height) };
    })()
    : null;
  const liveArea = !interacting && live && live.length > 1 && tool !== "draw" ? rectOf(live[0], live[live.length - 1]) : null;
  const shown = highlight?.area ?? null;

  return (
    <div ref={box} className="design-surface" data-design-surface data-interact={interacting ? "true" : undefined} onPointerDown={down} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up}>
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {items.map((item, index) => (
          <g key={item.id} className="design-mark" data-op={item.op}>
            {item.op === "draw" ? <Drawn shape={item.shape} points={item.points} /> : item.area && <rect x={item.area.x} y={item.area.y} width={item.area.w} height={item.area.h} />}
            <title>{index + 1}</title>
          </g>
        ))}
        {area && <rect className="design-area" x={area.x} y={area.y} width={area.w} height={area.h} />}
        {ghostRect && <rect className="design-ghost" x={ghostRect.x} y={ghostRect.y} width={ghostRect.w} height={ghostRect.h} />}
        {liveArea && <rect className="design-area" x={liveArea.x} y={liveArea.y} width={liveArea.w} height={liveArea.h} />}
        {live && tool === "draw" && <g className="design-mark" data-live="true"><Drawn shape={shape} points={live} /></g>}
        {shown && <rect className="design-highlight" x={shown.x} y={shown.y} width={shown.w} height={shown.h} />}
      </svg>
      {ghostRect && <div className="design-ghost-grip" aria-label="Drag the preview" onPointerDown={grabGhost} style={{ left: `${ghostRect.x * 100}%`, top: `${ghostRect.y * 100}%`, width: `${ghostRect.w * 100}%`, height: `${ghostRect.h * 100}%` }} />}
      {highlight && <p className="design-highlight-label" role="status">{highlight.label ?? "The agent points here"}{highlight.el ? ` (${highlight.el})` : ""}</p>}
    </div>
  );
}
