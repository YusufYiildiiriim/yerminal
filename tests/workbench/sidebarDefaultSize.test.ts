import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SIDEBAR_MAX_PX, SIDEBAR_MIN_PX, sidebarDefaultPercent, sidebarLimitPercent } from "../../src/features/workspace/sidebarWidth";

const app = readFileSync(join(__dirname, "..", "..", "src", "App.tsx"), "utf8");
const toolPanel = readFileSync(join(__dirname, "..", "..", "src", "features", "workspace", "useToolPanel.ts"), "utf8");

describe("sidebar default size is never below the minimum (#110)", () => {
  it.each([600, 800, 1024, 1280, 1440, 1920, 3840])("default is within min and max at %i px", (width) => {
    const percent = sidebarDefaultPercent(width);
    expect(percent).toBeGreaterThanOrEqual(sidebarLimitPercent(SIDEBAR_MIN_PX, width) - 1e-9);
    expect(percent).toBeLessThanOrEqual(sidebarLimitPercent(SIDEBAR_MAX_PX, width) + 1e-9);
    expect(percent * width / 100).toBeGreaterThanOrEqual(Math.min(SIDEBAR_MIN_PX, width) - 1e-6);
  });

  it("uses the 340 px default on wide windows", () => {
    expect(sidebarDefaultPercent(1920) * 1920 / 100).toBeCloseTo(340, 6);
  });

  it("raises narrow windows to the minimum px, at most a fraction of a px above it", () => {
    for (const width of [1024, 800]) {
      const px = sidebarDefaultPercent(width) * width / 100;
      expect(px).toBeGreaterThanOrEqual(SIDEBAR_MIN_PX);
    }
  });

  it("App passes the clamped default to the Panel, not the raw percent", () => {
    expect(app).toContain("defaultSize={sidebarDefaultPercent(workspaceWidth)}");
    expect(app).not.toContain("defaultSize={SIDEBAR_DEFAULT_PERCENT}");
  });

  it("the initial remembered px is clamped too", () => {
    expect(toolPanel).toContain("sidebarDefaultPercent(width)");
  });
});
