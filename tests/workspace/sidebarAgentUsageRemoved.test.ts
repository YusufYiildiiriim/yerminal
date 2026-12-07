import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Issue #100: agent usage moved to the title bar, so the terminal sidebar no longer owns it.
const workspacePanel = readFileSync(join(process.cwd(), "src", "features", "workspace", "WorkspacePanel.tsx"), "utf8");
const app = readFileSync(join(process.cwd(), "src", "App.tsx"), "utf8");

describe("agent usage placement", () => {
  it("the terminal sidebar has no agent usage section, toggle or prop", () => {
    expect(workspacePanel).not.toMatch(/sidebar-agent|AgentUsagePanel|agentUsageEnabled|agentUsageOpen/);
    expect(app).not.toMatch(/<WorkspacePanel[^>]*agentUsageEnabled/);
  });
});
