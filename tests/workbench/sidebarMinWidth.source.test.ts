import { readAppSource } from "../support/appSource";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const app = readAppSource();

describe("workspace sidebar Panel limits", () => {
  it("takes its min and max from the pixel limits, not fixed percents", () => {
    expect(app).toContain("minSize={sidebarLimitPercent(SIDEBAR_MIN_PX, workspaceWidth)}");
    expect(app).toContain("maxSize={sidebarLimitPercent(SIDEBAR_MAX_PX, workspaceWidth)}");
    expect(app).not.toContain("minSize={20} maxSize={38}");
  });

  it("uses the workspace width for the collapsed size too, and measures it before first paint", () => {
    expect(app).toContain("collapsedSize={5000 / Math.max(920, workspaceWidth)}");
    expect(app).toMatch(/useLayoutEffect\(\(\) => \{\s*const body = shellBodyRef\.current/);
  });
});
