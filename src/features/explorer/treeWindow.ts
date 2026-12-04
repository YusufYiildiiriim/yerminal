// Fixed height of one explorer tree row; must match `.workspace-tree-row` in app.css.
export const TREE_ROW_HEIGHT = 27;

// Rows rendered before the viewport has been measured (e.g. first paint).
const UNMEASURED_ROW_COUNT = 40;

/**
 * Index range `[start, end)` of rows to render for the current scroll position.
 * `scrollTop` and `viewportHeight` are relative to the top of the row list.
 */
export function visibleRowRange({ rowCount, rowHeight, scrollTop, viewportHeight, overscan }: {
  rowCount: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan: number;
}): { start: number; end: number } {
  if (rowCount <= 0) return { start: 0, end: 0 };
  if (viewportHeight <= 0) return { start: 0, end: Math.min(rowCount, UNMEASURED_ROW_COUNT) };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight) - overscan;
  const last = Math.ceil((Math.max(0, scrollTop) + viewportHeight) / rowHeight) + overscan;
  return {
    start: Math.min(rowCount, Math.max(0, first)),
    end: Math.min(rowCount, Math.max(0, last)),
  };
}
