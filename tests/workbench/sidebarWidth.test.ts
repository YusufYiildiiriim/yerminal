import { describe, expect, it } from "vitest";
import { SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, clampSidebarWidth, sidebarLimitPercent, workspaceWidthPx } from "../../src/features/workspace/sidebarWidth";

describe("sidebar limits when the right app dock takes space", () => {
  it("gives the workspace the shell width minus the open dock", () => {
    expect(workspaceWidthPx(1400, 380)).toBe(1020);
  });

  it("uses the whole shell when the dock is closed (width 0)", () => {
    expect(workspaceWidthPx(1400, 0)).toBe(1400);
  });

  it("never reports less than 1 px and ignores a non-finite dock width", () => {
    expect(workspaceWidthPx(300, 380)).toBe(1);
    expect(workspaceWidthPx(1400, Number.NaN)).toBe(1400);
  });

  it("keeps the sidebar minimum in px of the remaining workspace, not of the window", () => {
    const workspace = workspaceWidthPx(1400, 380);
    const minPercent = sidebarLimitPercent(SIDEBAR_MIN_PX, workspace);
    expect(minPercent * workspace / 100).toBeCloseTo(SIDEBAR_MIN_PX, 6);
  });
});

describe("sidebar width limits", () => {
  it("uses a 320 px minimum and a 560 px maximum", () => {
    expect(SIDEBAR_MIN_PX).toBe(320);
    expect(SIDEBAR_MAX_PX).toBe(560);
  });

  it("clamps a saved width below the minimum up to the minimum", () => {
    expect(clampSidebarWidth(80)).toBe(320);
  });

  it("clamps widths above the maximum down to the maximum and keeps widths in range", () => {
    expect(clampSidebarWidth(900)).toBe(560);
    expect(clampSidebarWidth(400)).toBe(400);
  });

  it("falls back to the minimum for non-finite input", () => {
    expect(clampSidebarWidth(Number.NaN)).toBe(320);
  });

  it("converts px limits to percent of the window so the minimum holds as the window shrinks", () => {
    expect(sidebarLimitPercent(320, 1000)).toBe(32);
    expect(sidebarLimitPercent(560, 1000)).toBe(56);
    expect(sidebarLimitPercent(320, 800)).toBe(40);
    expect(sidebarLimitPercent(320, 1920)).toBeCloseTo(16.67, 2);
  });
});
