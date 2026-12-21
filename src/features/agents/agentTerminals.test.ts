import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../terminal/terminalTypes";
import { agentSubtreeIds, agentTreeRows, removeAgentSubtree } from "./agentTerminals";

function agent(id: string, parentId?: string): TerminalSession {
  return {
    id,
    name: id,
    shell: "bash",
    shellLabel: "test",
    workingDirectory: null,
    exited: false,
    ...(parentId !== undefined ? { parentId } : {}),
  };
}

const ids = (terminals: readonly TerminalSession[]) => terminals.map((terminal) => terminal.id);
const rowIds = (rows: ReturnType<typeof agentTreeRows>) => rows.map((row) => `${row.terminal.id}@${row.depth}`);

describe("agentTreeRows", () => {
  it("nests three levels: main, lider, writers, each child right under its parent", () => {
    const terminals = [
      agent("main"),
      agent("lider", "main"),
      agent("w1", "lider"),
      agent("w2", "lider"),
      agent("other-root"),
      agent("w3", "lider"),
    ];
    expect(rowIds(agentTreeRows(terminals))).toEqual([
      "main@0",
      "lider@1",
      "w1@2",
      "w2@2",
      "w3@2",
      "other-root@0",
    ]);
  });

  it("keeps spawn order among siblings and computes depth without a backend depth field", () => {
    const terminals = [agent("root"), agent("b", "root"), agent("a", "root"), agent("deep", "a")];
    const rows = agentTreeRows(terminals);
    expect(rowIds(rows)).toEqual(["root@0", "b@1", "a@1", "deep@2"]);
    expect(rows[1].hasChildren).toBe(false);
    expect(rows[2].hasChildren).toBe(true);
  });

  it("shows an agent whose parent is unknown at root level (orphan)", () => {
    const terminals = [agent("main"), agent("orphan", "missing-parent"), agent("child", "orphan")];
    expect(rowIds(agentTreeRows(terminals))).toEqual(["main@0", "orphan@0", "child@1"]);
  });

  it("hides the rows under a collapsed agent but keeps the collapsed row", () => {
    const terminals = [agent("main"), agent("lider", "main"), agent("w1", "lider")];
    const rows = agentTreeRows(terminals, new Set(["lider"]));
    expect(rowIds(rows)).toEqual(["main@0", "lider@1"]);
    expect(rows[1].expanded).toBe(false);
    expect(rows[1].hasChildren).toBe(true);
  });

  it("breaks a parent cycle so every terminal appears once", () => {
    const terminals = [agent("a", "b"), agent("b", "a")];
    const rows = agentTreeRows(terminals);
    expect(rows.map((row) => row.terminal.id).sort()).toEqual(["a", "b"]);
  });
});

describe("removeAgentSubtree", () => {
  const tree = [
    agent("main"),
    agent("lider", "main"),
    agent("w1", "lider"),
    agent("w2", "lider"),
    agent("sub", "w1"),
    agent("sibling", "main"),
  ];

  it("removes the closed agent and its whole subtree, keeping order of the rest", () => {
    expect(ids(removeAgentSubtree(tree, "lider"))).toEqual(["main", "sibling"]);
  });

  it("removes a mid-level agent and only its own subtree", () => {
    expect(ids(removeAgentSubtree(tree, "w1"))).toEqual(["main", "lider", "w2", "sibling"]);
  });

  it("returns the same terminals for an unknown id", () => {
    expect(ids(removeAgentSubtree(tree, "nope"))).toEqual(ids(tree));
  });

  it("lists the subtree ids of a root, including the root", () => {
    expect(agentSubtreeIds(tree, "lider").sort()).toEqual(["lider", "sub", "w1", "w2"].sort());
    expect(agentSubtreeIds(tree, "nope")).toEqual([]);
  });
});
