/** Pixel limits for the workspace tools sidebar (the Panel that holds the rail and its content). */
export const SIDEBAR_MIN_PX = 320;
export const SIDEBAR_MAX_PX = 560;
/** Starting share of the workspace the sidebar takes before any user drag. */
export const SIDEBAR_DEFAULT_PERCENT = 25;
/** Starting width (px) of the sidebar card: the design reference draws it 340 px wide. */
export const SIDEBAR_DEFAULT_PX = 340;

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
  const clamped = Math.min(sidebarMaxPx(workspaceWidth), Math.max(sidebarMinPx(workspaceWidth), px));
  return clamped === sidebarMinPx(workspaceWidth) ? sidebarMinPercent(workspaceWidth) : sidebarLimitPercent(clamped, workspaceWidth);
}

/** Converts a px width to the percent the resizable panel group expects, for a window of the given width. */
export function sidebarLimitPercent(px: number, viewportWidth: number): number {
  return Math.min(100, (px * 100) / Math.max(1, viewportWidth));
}

/** Width of the left rail card (px). The rail is its own card beside the Panel; it is not part of the Panel size. */
export const SIDEBAR_RAIL_PX = 48;
/**
 * Starting Panel size (percent) for a workspace of the given width: 340 px, raised to the px minimum on narrow
 * windows (and capped at the px maximum), so the default never sits below the Panel minSize.
 */
export function sidebarDefaultPercent(workspaceWidth: number): number {
  const min = sidebarMinPercent(workspaceWidth);
  const max = sidebarMaxPercent(workspaceWidth);
  return Math.min(max, Math.max(min, sidebarLimitPercent(SIDEBAR_DEFAULT_PX, workspaceWidth)));
}

/** Share of the Panel space the terminal/editor center keeps at least (matches the center Panel minSize). */
export const SIDEBAR_CENTER_MIN_PERCENT = 35;

/**
 * Width the Panel percents refer to: the PanelGroup width minus its resize handles. Measure the real group, not the shell
 * (the shell adds padding, a gap and the right rail around it). Never below 1.
 */
export function workspacePanelWidthPx(groupWidth: number, handleWidths: number[]): number {
  const handles = handleWidths.reduce((sum, w) => sum + (Number.isFinite(w) ? Math.max(0, w) : 0), 0);
  return Math.max(1, (Number.isFinite(groupWidth) ? groupWidth : 0) - handles);
}

/** Largest sidebar px that still leaves the center its minimum share. */
function sidebarRoomPx(panelWidth: number): number {
  return panelWidth * (100 - SIDEBAR_CENTER_MIN_PERCENT) / 100;
}

/** Sidebar minimum in px: 320, or less only when the center minimum leaves no room for 320 (narrow window with the Apps dock open). */
export function sidebarMinPx(panelWidth: number): number {
  return Math.min(SIDEBAR_MIN_PX, sidebarRoomPx(panelWidth));
}

/** Sidebar maximum in px: 560, capped so the center keeps its minimum, never below the minimum. */
export function sidebarMaxPx(panelWidth: number): number {
  return Math.max(sidebarMinPx(panelWidth), Math.min(SIDEBAR_MAX_PX, sidebarRoomPx(panelWidth)));
}

/**
 * Sidebar minimum as a Panel percent, rounded UP to one decimal. The panel library writes flexGrow = size.toPrecision(3),
 * so an exact 44.444 % would render as 44.4 % (319.68 px at 720 px); a one-decimal value survives that rounding unchanged.
 * Rounding up also keeps the center's 35 % share: the narrow-window minimum (65 %) stays exactly 65.0 (epsilon guard).
 */
export function sidebarMinPercent(panelWidth: number): number {
  const exact = sidebarLimitPercent(sidebarMinPx(panelWidth), panelWidth);
  return Math.min(100, Math.ceil(exact * 10 - 1e-9) / 10);
}

export function sidebarMaxPercent(panelWidth: number): number {
  return sidebarLimitPercent(sidebarMaxPx(panelWidth), panelWidth);
}
