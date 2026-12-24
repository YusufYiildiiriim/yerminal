import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { TREE_OVERSCAN_ROWS, TREE_ROW_HEIGHT, TREE_WINDOW_MIN_ROWS, visibleRowRange } from "./treeWindow";

type Keyed = { key: string };
type ScrollMetrics = { scrollTop: number; viewportHeight: number };

// The explorer's scroll container; the list measures its own position inside it.
const SCROLLER_SELECTOR = ".workspace-explorer-tree";

/**
 * The rows of one folder's list. The DOM shape is the same in both modes (one wrapper, one element per row, keyed by row key).
 * Above TREE_WINDOW_MIN_ROWS only the rows in view (plus overscan) are rendered, with in-flow spacers standing in for the rest.
 * `renderRow` must return an element keyed by `row.key`.
 * `scrollKey` names a row to scroll to and focus once it is in the list; `onScrolled` then clears it.
 */
export function VirtualTreeList<Row extends Keyed>({ rows, renderRow, scrollKey = null, onScrolled }: { rows: Row[]; renderRow: (row: Row) => ReactNode; scrollKey?: string | null; onScrolled?: () => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  // Key of the row holding focus; kept mounted while it is out of the window so focus is not lost.
  const focusedKeyRef = useRef<string | null>(null);
  const [metrics, setMetrics] = useState<ScrollMetrics>({ scrollTop: 0, viewportHeight: 0 });
  const windowed = rows.length > TREE_WINDOW_MIN_ROWS;

  const measure = useCallback(() => {
    const list = listRef.current;
    const scroller = list?.closest<HTMLElement>(SCROLLER_SELECTOR);
    if (!list || !scroller) return;
    const listTop = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const next = { scrollTop: scroller.scrollTop - listTop, viewportHeight: scroller.clientHeight };
    setMetrics((previous) => (previous.scrollTop === next.scrollTop && previous.viewportHeight === next.viewportHeight ? previous : next));
  }, []);

  // Measured after every render: rows above this list may have grown or shrunk. Runs before paint.
  useLayoutEffect(() => {
    if (windowed) measure();
  });

  useEffect(() => {
    const scroller = listRef.current?.closest<HTMLElement>(SCROLLER_SELECTOR);
    if (!scroller) return;
    scroller.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [measure]);

  useLayoutEffect(() => {
    if (scrollKey === null) return;
    const index = rows.findIndex((row) => row.key === scrollKey);
    const list = listRef.current;
    if (index === -1 || !list) return;
    const element = Array.from(list.children).find((child): child is HTMLElement => child instanceof HTMLElement && child.dataset.treeKey === scrollKey);
    if (element) {
      element.scrollIntoView?.({ block: "center" });
      element.querySelector<HTMLElement>(".workspace-tree-entry")?.focus({ preventScroll: true });
      onScrolled?.();
      return;
    }
    // Outside the rendered window: move the window there; the next render has the row.
    const scroller = list.closest<HTMLElement>(SCROLLER_SELECTOR);
    if (!scroller) return;
    const listTop = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = listTop + index * TREE_ROW_HEIGHT - (scroller.clientHeight - TREE_ROW_HEIGHT) / 2;
    measure();
  }, [measure, metrics, onScrolled, rows, scrollKey]);

  const range = windowed
    ? visibleRowRange({ rowCount: rows.length, rowHeight: TREE_ROW_HEIGHT, scrollTop: metrics.scrollTop, viewportHeight: metrics.viewportHeight, overscan: TREE_OVERSCAN_ROWS })
    : { start: 0, end: rows.length };
  const indexes: number[] = [];
  for (let index = range.start; index < range.end; index += 1) indexes.push(index);
  const focusedKey = focusedKeyRef.current;
  if (windowed && focusedKey !== null) {
    const focusedIndex = rows.findIndex((row) => row.key === focusedKey);
    if (focusedIndex !== -1 && (focusedIndex < range.start || focusedIndex >= range.end)) {
      indexes.push(focusedIndex);
      indexes.sort((a, b) => a - b);
    }
  }

  const children: ReactNode[] = [];
  const spacer = (start: number, count: number) => <div key={`gap:${start}`} className="workspace-tree-spacer" aria-hidden="true" style={{ height: count * TREE_ROW_HEIGHT }} />;
  let next = 0;
  for (const index of indexes) {
    if (windowed && index > next) children.push(spacer(next, index - next));
    children.push(renderRow(rows[index]));
    next = index + 1;
  }
  if (windowed && next < rows.length) children.push(spacer(next, rows.length - next));

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-tree-key]");
    focusedKeyRef.current = row && event.currentTarget.contains(row) ? row.dataset.treeKey ?? null : null;
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focusedKeyRef.current = null;
  };

  return <div ref={listRef} className="workspace-tree-children" role="group" data-windowed={windowed ? "true" : "false"} onFocus={onFocus} onBlur={onBlur}>
    {children}
  </div>;
}
