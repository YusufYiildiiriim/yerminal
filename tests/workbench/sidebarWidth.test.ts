import { describe, expect, it } from "vitest";
import { SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, clampSidebarWidth, preservedSidebarPercent, sidebarLimitPercent, sidebarMaxPercent, sidebarMinPercent, workspaceWidthPx } from "../../src/features/workspace/sidebarWidth";

describe("sidebar keeps its px width when the workspace width changes", () => {
  it("keeps the same px when the dock opens and the workspace shrinks", () => {
    const percent = preservedSidebarPercent(400, 1020);
    expect(percent * 1020 / 100).toBeCloseTo(400, 6);
  });

  it("returns to the same px when the dock closes and the workspace grows again", () => {
    const shrunk = preservedSidebarPercent(400, 1020);
    const grown = preservedSidebarPercent(400, 1400);
    expect(grown * 1400 / 100).toBeCloseTo(400, 6);
    expect(grown).toBeLessThan(shrunk);
  });

  it("clamps the remembered px to the minimum and maximum", () => {
    // The minimum is rounded up to one decimal (see sidebarMinPercent), so it may sit a fraction of a px above 320.
    const minPx = preservedSidebarPercent(200, 1020) * 1020 / 100;
    expect(minPx).toBeGreaterThanOrEqual(SIDEBAR_MIN_PX);
    expect(minPx).toBeLessThan(SIDEBAR_MIN_PX + 1);
    expect(preservedSidebarPercent(900, 1020) * 1020 / 100).toBeCloseTo(SIDEBAR_MAX_PX, 6);
  });

  it("falls back to the minimum for a non-finite remembered width", () => {
    const px = preservedSidebarPercent(Number.NaN, 1020) * 1020 / 100;
    expect(px).toBeGreaterThanOrEqual(SIDEBAR_MIN_PX);
    expect(px).toBeLessThan(SIDEBAR_MIN_PX + 1);
  });
});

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

describe("sidebar min percent survives the panel library's rounding (#110)", () => {
  // react-resizable-panels 2.1.9 writes flexGrow = size.toPrecision(3), so the rendered size is the percent rounded to 3 significant digits.
  it.each([720, 760, 900, 1100, 1300])("keeps 320 px after 3-digit rounding in a %i px panel group", (groupWidth) => {
    const rendered = Number(sidebarMinPercent(groupWidth).toPrecision(3));
    expect(rendered * groupWidth / 100).toBeGreaterThanOrEqual(SIDEBAR_MIN_PX);
  });
});

describe("sidebar min and max percent stay ordered and keep the narrow-window center share", () => {
  it("never puts the rounded-up minimum above the maximum (panel minSize must not exceed maxSize)", () => {
    for (let width = 300; width <= 4000; width += 0.5) {
      expect(sidebarMinPercent(width)).toBeLessThanOrEqual(sidebarMaxPercent(width) + 1e-9);
    }
  });

  it("keeps the minimum at exactly 65.0 % when 320 px does not fit (center keeps 35 %)", () => {
    for (let width = 200; width < 492; width += 0.5) {
      expect(sidebarMinPercent(width)).toBe(65);
    }
  });
});
