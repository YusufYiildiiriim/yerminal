// Fixed height of one explorer tree row; must match `.app-shell[data-theme] .workspace-tree-row` in shell-ux.css
// (the theme rule overrides the 27px in app.css, so the rendered row is 26px).
export const TREE_ROW_HEIGHT = 26;

// Trees with more rows than this are windowed; smaller trees render every row in the same DOM shape.
export const TREE_WINDOW_MIN_ROWS = 120;

// Rows rendered above and below the viewport so quick scrolling does not show blank space.
export const TREE_OVERSCAN_ROWS = 8;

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
