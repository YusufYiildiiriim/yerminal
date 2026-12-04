import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { windowRange } from "./changeTree";

/** Fixed height of one change row (file or folder) in a windowed list. */
export const CHANGE_ROW_HEIGHT = 31;
/** Lists up to this many rows render in full; longer ones render only the rows near the viewport. */
export const WINDOW_THRESHOLD = 120;
/** Viewport height used before the scroll container can be measured (for example, while it is hidden). */
const FALLBACK_VIEWPORT = 600;
const OVERSCAN_ROWS = 6;

type View = { scrollTop: number; viewport: number };

function scrollParentOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/**
 * Renders a list of change rows. Short lists render every row as before. Long lists keep a spacer as tall as
 * the whole list and render only the rows under the nearest scrolling ancestor's viewport, so the DOM stays small.
 */
export function VirtualRows({ count, rowKey, renderRow }: { count: number; rowKey: (index: number) => string; renderRow: (index: number) => ReactNode }) {
  const windowed = count > WINDOW_THRESHOLD;
  const listRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ scrollTop: 0, viewport: FALLBACK_VIEWPORT });

  useLayoutEffect(() => {
    const list = listRef.current;
    const parent = list ? scrollParentOf(list) : null;
    if (!list || !parent || !windowed) return;
    const measure = () => {
      const listTop = list.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
      const next: View = { scrollTop: Math.max(0, parent.scrollTop - listTop), viewport: parent.clientHeight || FALLBACK_VIEWPORT };
      setView((current) => (current.scrollTop === next.scrollTop && current.viewport === next.viewport ? current : next));
    };
    measure();
    parent.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      parent.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [windowed, count]);

  // One structure in both modes: a row keeps its element (and focus) when the list crosses the threshold.
  const { start, end } = windowed ? windowRange(count, CHANGE_ROW_HEIGHT, view.scrollTop, view.viewport, OVERSCAN_ROWS) : { start: 0, end: count };
  const rows = [];
  for (let index = start; index < end; index += 1) {
    const placed = windowed ? { position: "absolute" as const, top: index * CHANGE_ROW_HEIGHT, left: 0, right: 0, height: CHANGE_ROW_HEIGHT, overflow: "hidden" as const } : undefined;
    rows.push(<div key={rowKey(index)} className="change-virtual-row" style={placed}>{renderRow(index)}</div>);
  }
  return <div ref={listRef} className="change-virtual-list" style={windowed ? { position: "relative", height: count * CHANGE_ROW_HEIGHT } : undefined}>{rows}</div>;
}
