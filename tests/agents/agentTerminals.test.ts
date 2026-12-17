import { describe, expect, it } from "vitest";
import { addAgentTerminal, agentChildrenCloseNote, agentDotStatus, agentGroupId, applyAgentStatus, isAgentSpawned, isAgentStatusEvent, orderWithChildren, placeAgentTerminal, withAgentsExited, type AgentSpawned } from "../../src/features/agents/agentTerminals";
import { mcpAddCommand } from "../../src/features/ai-setup/mcpSetup";
import type { TerminalSession, TerminalWorkspace } from "../../src/features/terminal/terminalTypes";

const terminal = (id: string, extra: Partial<TerminalSession> = {}): TerminalSession => ({ id, name: id, shell: "powershell", shellLabel: "PowerShell", workingDirectory: null, exited: false, ...extra });
const workspace = (id: string, terminalIds: string[], activeGroupId = "g1"): TerminalWorkspace => ({
  id, name: id, rootPath: "", folderPaths: [], terminalIds, activeTerminalId: terminalIds[0] ?? null, layout: null, activeGroupId,
  groups: [{ id: "g1", name: "Terminal 1", terminalIds, activeTerminalId: terminalIds[0] ?? null, layout: null }],
});
const spawn = (id: string, parentId = "p1"): AgentSpawned => ({ id, parentId, name: `Agent ${id}`, profileId: "claude", workingDirectory: "D:/work" });

describe("placeAgentTerminal", () => {
  it("creates the Agents group in the parent's workspace without changing focus", () => {
    const result = placeAgentTerminal([workspace("w1", []), workspace("w2", ["p1"])], "w1", spawn("a1"), "Main");
    const target = result[1];
    const group = target.groups.find((item) => item.id === agentGroupId("p1"));
    expect(group).toMatchObject({ name: "Agents · Main", terminalIds: ["a1"] });
    expect(target.activeGroupId).toBe("g1");
    expect(target.activeTerminalId).toBe("p1");
    expect(target.terminalIds).toEqual(["p1", "a1"]);
    expect(result[0].groups).toHaveLength(1);
  });
  it("reuses the group for a second sub-agent and ignores a repeated id", () => {
    const first = placeAgentTerminal([workspace("w1", ["p1"])], "w1", spawn("a1"), "Main");
    const second = placeAgentTerminal(first, "w1", spawn("a2"), "Main");
    expect(second[0].groups.find((item) => item.id === agentGroupId("p1"))?.terminalIds).toEqual(["a1", "a2"]);
    expect(placeAgentTerminal(second, "w1", spawn("a2"), "Main")).toBe(second);
  });
  it("falls back to the active workspace when the parent is unknown and keeps group names unique", () => {
    const base = workspace("w1", []);
    base.groups.push({ id: "other", name: "Agents · Main", terminalIds: [], activeTerminalId: null, layout: null });
    const result = placeAgentTerminal([base], "w1", spawn("a1", "ghost"), "Main");
    expect(result[0].groups.find((item) => item.id === agentGroupId("ghost"))?.name).toBe("Agents · Main (2)");
  });
});

describe("agent terminal rows", () => {
  it("adds the row once, without focus on start and with the parent link", () => {
    const rows = addAgentTerminal([terminal("p1")], spawn("a1"), 5);
    expect(rows[1]).toMatchObject({ id: "a1", parentId: "p1", profileId: "claude", focusOnStart: false, agentStatus: "running", exited: false });
    expect(addAgentTerminal(rows, spawn("a1"), 6)).toBe(rows);
  });
  it("follows agent-status and marks exited", () => {
    let rows = addAgentTerminal([terminal("p1")], spawn("a1"), 5);
    rows = applyAgentStatus(rows, { id: "a1", status: "waiting" });
    expect(agentDotStatus(rows[1])).toBe("waiting");
    rows = applyAgentStatus(rows, { id: "a1", status: "reported", report: "done" });
    expect(rows[1]).toMatchObject({ agentStatus: "reported", agentReport: "done" });
    rows = applyAgentStatus(rows, { id: "a1", status: "exited" });
    expect(rows[1].exited).toBe(true);
    expect(agentDotStatus(rows[1])).toBe("exited");
  });
  it("ignores status for plain terminals and unknown ids", () => {
    const rows = [terminal("p1")];
    expect(applyAgentStatus(rows, { id: "p1", status: "exited" })).toBe(rows);
    expect(applyAgentStatus(rows, { id: "nope", status: "exited" })).toBe(rows);
    expect(agentDotStatus(rows[0])).toBeNull();
  });
});

describe("sidebar order and close note", () => {
  it("lists sub-agents right after their parent", () => {
    const rows = [terminal("p1"), terminal("x"), terminal("a1", { parentId: "p1" }), terminal("a2", { parentId: "p1" })];
    expect(orderWithChildren(rows).map((item) => item.id)).toEqual(["p1", "a1", "a2", "x"]);
  });
  it("keeps a sub-agent whose parent is in another group", () => {
    expect(orderWithChildren([terminal("a1", { parentId: "p1" })]).map((item) => item.id)).toEqual(["a1"]);
  });
  it("counts only live sub-agents in the close note", () => {
    const rows = [terminal("p1"), terminal("a1", { parentId: "p1" }), terminal("a2", { parentId: "p1", exited: true }), terminal("a3", { parentId: "p1", agentStatus: "exited" })];
    expect(agentChildrenCloseNote(rows, "p1")).toBe(" Its 1 sub-agent will keep running.");
    expect(agentChildrenCloseNote(rows, "x")).toBe("");
  });
  it("marks sub-agents exited for the saved snapshot", () => {
    const rows = withAgentsExited([terminal("p1"), terminal("a1", { parentId: "p1" })]);
    expect(rows.map((item) => item.exited)).toEqual([false, true]);
  });
});

describe("event payloads and setup command", () => {
  it("validates payloads", () => {
    expect(isAgentSpawned(spawn("a1"))).toBe(true);
    expect(isAgentSpawned({ id: "a1" })).toBe(false);
    expect(isAgentStatusEvent({ id: "a1", status: "waiting" })).toBe(true);
    expect(isAgentStatusEvent({ id: "a1", status: "busy" })).toBe(false);
  });
  it("builds the agents MCP install commands", () => {
    expect(mcpAddCommand("claude", "yerminal-agents", "@yerminal/agents-mcp")).toBe("claude mcp add --scope user yerminal-agents -- npx -y @yerminal/agents-mcp");
    expect(mcpAddCommand("codex", "yerminal-agents", "@yerminal/agents-mcp")).toBe("codex mcp add yerminal-agents -- npx -y @yerminal/agents-mcp");
  });
});
