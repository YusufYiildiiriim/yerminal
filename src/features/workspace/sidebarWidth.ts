/** Pixel limits for the workspace tools sidebar (the Panel that holds the rail and its content). */
export const SIDEBAR_MIN_PX = 320;
export const SIDEBAR_MAX_PX = 560;
/** Starting share of the workspace the sidebar takes before any user drag. */
export const SIDEBAR_DEFAULT_PERCENT = 25;

/** Clamps a sidebar width in px to the allowed range. Non-finite input falls back to the minimum. */
export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_MIN_PX;
  return Math.min(SIDEBAR_MAX_PX, Math.max(SIDEBAR_MIN_PX, px));
}

/**
 * Width the workspace (sidebar plus terminals) has once the right app dock takes its share of the shell.
 * The sidebar's px limits are percents of this width, so a dock that opens shrinks the workspace, not the sidebar below its minimum.
 */
export function workspaceWidthPx(shellWidth: number, dockWidth: number): number {
  const dock = Number.isFinite(dockWidth) ? Math.max(0, dockWidth) : 0;
  return Math.max(1, shellWidth - dock);
}

/**
 * Percent of the workspace that keeps the sidebar at its remembered px width, clamped to the sidebar px limits.
 * Used when the workspace width changes (dock opened, closed or resized) so the sidebar does not shrink with it.
 */
export function preservedSidebarPercent(rememberedPx: number, workspaceWidth: number): number {
  const px = Number.isFinite(rememberedPx) ? clampSidebarWidth(rememberedPx) : SIDEBAR_MIN_PX;
  return sidebarLimitPercent(px, workspaceWidth);
}

/** Converts a px width to the percent the resizable panel group expects, for a window of the given width. */
export function sidebarLimitPercent(px: number, viewportWidth: number): number {
  return Math.min(100, (px * 100) / Math.max(1, viewportWidth));
}
