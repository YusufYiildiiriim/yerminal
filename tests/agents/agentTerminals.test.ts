import { describe, expect, it } from "vitest";
import { addAgentTerminal, agentChildrenCloseNote, agentCountLabel, agentDotStatus, agentPaneView, agentSidebarTree, applyAgentStatus, dissolveLegacyAgentGroups, hasLegacyAgentGroups, isAgentClosed, isAgentSpawned, isAgentStatusEvent, moveAgentChildrenWithParent, placeAgentTerminal, withAgentsExited, type AgentSpawned } from "../../src/features/agents/agentTerminals";
import { buildTerminalLayout } from "../../src/features/terminal/terminalLayoutTree";
import { moveTerminalBetweenGroups } from "../../src/features/terminal/terminalWorkspaceActions";
import { mcpAddCommand } from "../../src/features/ai-setup/mcpSetup";
import type { TerminalSession, TerminalWorkspace } from "../../src/features/terminal/terminalTypes";

const terminal = (id: string, extra: Partial<TerminalSession> = {}): TerminalSession => ({ id, name: id, shell: "powershell", shellLabel: "PowerShell", workingDirectory: null, exited: false, ...extra });
const workspace = (id: string, terminalIds: string[], activeGroupId = "g1"): TerminalWorkspace => ({
  id, name: id, rootPath: "", folderPaths: [], terminalIds, activeTerminalId: terminalIds[0] ?? null, layout: null, activeGroupId,
  groups: [{ id: "g1", name: "Terminal 1", terminalIds, activeTerminalId: terminalIds[0] ?? null, layout: null }],
});
const spawn = (id: string, parentId = "p1"): AgentSpawned => ({ id, parentId, name: `Agent ${id}`, profileId: "claude", workingDirectory: "D:/work" });

describe("placeAgentTerminal", () => {
  it("adds the sub-agent to the parent's group without touching layout or focus", () => {
    const parent = workspace("w2", ["p1"]);
    const layout = parent.groups[0].layout;
    const result = placeAgentTerminal([workspace("w1", []), parent], "w1", spawn("a1"));
    const target = result[1];
    expect(target.groups).toHaveLength(1);
    expect(target.groups[0].terminalIds).toEqual(["p1", "a1"]);
    expect(target.groups[0].layout).toBe(layout);
    expect(target.groups[0].activeTerminalId).toBe("p1");
    expect(target.activeGroupId).toBe("g1");
    expect(target.terminalIds).toEqual(["p1", "a1"]);
    expect(result[0].groups[0].terminalIds).toEqual([]);
  });
  it("uses the parent's group even when another group is active", () => {
    const base = workspace("w1", ["p1"]);
    base.groups.push({ id: "g2", name: "Terminal 2", terminalIds: ["x"], activeTerminalId: "x", layout: null });
    base.activeGroupId = "g2";
    const result = placeAgentTerminal([base], "w1", spawn("a1"));
    expect(result[0].groups.map((group) => group.terminalIds)).toEqual([["p1", "a1"], ["x"]]);
    expect(result[0].activeGroupId).toBe("g2");
  });
  it("falls back to the active workspace and group when the parent is unknown, and ignores a repeated id", () => {
    const first = placeAgentTerminal([workspace("w1", ["x"])], "w1", spawn("a1", "ghost"));
    expect(first[0].groups[0].terminalIds).toEqual(["x", "a1"]);
    expect(placeAgentTerminal(first, "w1", spawn("a1", "ghost"))).toBe(first);
  });
});

describe("moveAgentChildrenWithParent", () => {
  const rows = [terminal("p1"), terminal("x"), terminal("a1", { parentId: "p1" }), terminal("a2", { parentId: "a1" }), terminal("b1", { parentId: "x" })];
  const groups = () => ({
    activeGroupId: "g1",
    groups: [
      { id: "g1", name: "Terminal 1", terminalIds: ["p1", "x", "a1", "a2", "b1"], activeTerminalId: "a1", layout: buildTerminalLayout(["p1", "x"]) },
      { id: "g2", name: "Terminal 2", terminalIds: ["y"], activeTerminalId: "y", layout: buildTerminalLayout(["y"]) },
    ],
  });
  it("moves the parent's sub-agents and theirs into the parent's new group, leaving others", () => {
    const moved = moveTerminalBetweenGroups(groups(), "p1", "g2");
    const result = moveAgentChildrenWithParent(moved, "p1", rows);
    expect(result.groups[0].terminalIds).toEqual(["x", "b1"]);
    expect(result.groups[0].activeTerminalId).toBe("x");
    expect(result.groups[1].terminalIds).toEqual(["y", "p1", "a1", "a2"]);
    expect(result.groups[1].layout).toBe(moved.groups[1].layout);
    expect(result.groups[1].activeTerminalId).toBe(moved.groups[1].activeTerminalId);
    expect(result.activeGroupId).toBe("g2");
    const tree = agentSidebarTree(result.groups[1].terminalIds.map((id) => rows.find((item) => item.id === id) ?? terminal(id)), rows);
    expect(tree.map((entry) => entry.kind === "terminal" ? [entry.terminal.id, entry.children.map((child) => child.id)] : entry.kind))
      .toEqual([["y", []], ["p1", ["a1", "a2"]]]);
  });
  it("returns the same state when nothing has to move", () => {
    const state = groups();
    expect(moveAgentChildrenWithParent(state, "p1", rows)).toBe(state);
    expect(moveAgentChildrenWithParent(state, "missing", rows)).toBe(state);
  });
});

describe("dissolveLegacyAgentGroups", () => {
  const rows = [terminal("x"), terminal("p1"), terminal("a1", { parentId: "p1" }), terminal("a2", { parentId: "a1" }), terminal("o1", { parentId: "gone" })];
  const legacy = (): TerminalWorkspace => {
    const base = workspace("w1", ["x"]);
    const groups = [
      { id: "g1", name: "Terminal 1", terminalIds: ["x"], activeTerminalId: "x", layout: buildTerminalLayout(["x"]) },
      { id: "agent", name: "agent", terminalIds: ["p1"], activeTerminalId: "p1", layout: buildTerminalLayout(["p1"]) },
      { id: "agents-group-p1", name: "Agents · p1", terminalIds: ["a1"], activeTerminalId: "a1", layout: buildTerminalLayout(["a1"]) },
      { id: "agents-group-a1", name: "Agents · a1", terminalIds: ["a2"], activeTerminalId: "a2", layout: buildTerminalLayout(["a2"]) },
      { id: "agents-group-gone", name: "Agents · gone", terminalIds: ["o1"], activeTerminalId: "o1", layout: null },
    ];
    return { ...base, groups, activeGroupId: "agents-group-p1", terminalIds: groups.flatMap((group) => group.terminalIds) };
  };
  it("moves sub-agents under their live parent's group and drops the Agents groups", () => {
    const before = legacy();
    expect(hasLegacyAgentGroups([before])).toBe(true);
    const result = dissolveLegacyAgentGroups(before, rows);
    expect(hasLegacyAgentGroups([result])).toBe(false);
    expect(result.groups.map((group) => [group.id, group.terminalIds])).toEqual([["g1", ["x", "o1"]], ["agent", ["p1", "a1", "a2"]]]);
    expect(result.groups[1].layout).toBe(before.groups[1].layout);
    expect(result.activeGroupId).toBe("agent");
    expect(result.terminalIds).toEqual(["x", "o1", "p1", "a1", "a2"]);
    const tree = agentSidebarTree(["p1", "a1", "a2"].map((id) => rows.find((item) => item.id === id) ?? terminal(id)), rows);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ kind: "terminal", terminal: { id: "p1" } });
  });
  it("uses the group id to find the parent of a row without a link, and leaves clean workspaces alone", () => {
    const result = dissolveLegacyAgentGroups(legacy(), [terminal("x"), terminal("p1")]);
    expect(result.groups.find((group) => group.id === "agent")?.terminalIds).toEqual(["p1", "a1"]);
    const clean = workspace("w1", ["x"]);
    expect(dissolveLegacyAgentGroups(clean, rows)).toBe(clean);
  });
});

describe("agentSidebarTree", () => {
  it("nests sub-agents, including nested ones, under the top-most parent", () => {
    const rows = [terminal("p1"), terminal("x"), terminal("a1", { parentId: "p1" }), terminal("a2", { parentId: "a1" })];
    const tree = agentSidebarTree(rows, rows);
    expect(tree.map((entry) => entry.kind === "terminal" ? [entry.terminal.id, entry.children.map((child) => child.id)] : null))
      .toEqual([["p1", ["a1", "a2"]], ["x", []]]);
  });
  it("keeps sub-agents of a closed parent under a closed parent row with the saved name", () => {
    const rows = [terminal("a1", { parentId: "p1", parentName: "Main" }), terminal("a2", { parentId: "p1" })];
    expect(agentSidebarTree(rows, rows)).toEqual([{ kind: "parent", parentId: "p1", name: "Main", closed: true, children: rows }]);
  });
  it("marks a parent that lives in another group as away, not closed", () => {
    const child = terminal("a1", { parentId: "p1" });
    const [entry] = agentSidebarTree([child], [terminal("p1", { name: "Elsewhere" }), child]);
    expect(entry).toMatchObject({ kind: "parent", name: "Elsewhere", closed: false });
  });
  it("labels the sub-agent count", () => {
    expect(agentCountLabel(1)).toBe("1 agent");
    expect(agentCountLabel(3)).toBe("3 agents");
  });
});

describe("agentPaneView", () => {
  const rows = [terminal("p1"), terminal("q"), terminal("a1", { parentId: "p1" })];
  const layout = buildTerminalLayout(["p1", "q", "a1"]);
  it("keeps sub-agents out of the split panes and falls back to the parent as active", () => {
    const view = agentPaneView({ layout, visibleIds: ["p1", "q", "a1"], focusedId: null, activeId: "a1", terminals: rows });
    expect(view.visibleIds).toEqual(["p1", "q"]);
    expect(view.activeId).toBe("p1");
    expect(JSON.stringify(view.layout)).not.toContain("a1");
  });
  it("shows a sub-agent when it is opened from the sidebar", () => {
    const view = agentPaneView({ layout, visibleIds: ["p1", "q", "a1"], focusedId: "a1", activeId: "a1", terminals: rows });
    expect(view.visibleIds).toContain("a1");
    expect(view.activeId).toBe("a1");
  });
});

describe("agent terminal rows", () => {
  it("adds the row once, without focus on start and with the parent link", () => {
    const rows = addAgentTerminal([terminal("p1")], spawn("a1"), 5, "Main");
    expect(rows[1]).toMatchObject({ id: "a1", parentId: "p1", parentName: "Main", profileId: "claude", focusOnStart: false, agentStatus: "running", exited: false });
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

describe("close note and snapshot", () => {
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
    expect(isAgentClosed({ id: "a1", parentId: "p" })).toBe(true);
    expect(isAgentClosed({ parentId: "p" })).toBe(false);
    expect(isAgentClosed(null)).toBe(false);
  });
  it("builds the agents MCP install commands", () => {
    expect(mcpAddCommand("claude", "yerminal-agents", "@yerminal/agents-mcp")).toBe("claude mcp add --scope user yerminal-agents -- npx -y @yerminal/agents-mcp");
    expect(mcpAddCommand("codex", "yerminal-agents", "@yerminal/agents-mcp")).toBe("codex mcp add yerminal-agents -- npx -y @yerminal/agents-mcp");
  });
});
