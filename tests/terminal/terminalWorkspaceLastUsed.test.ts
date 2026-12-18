import { beforeEach, describe, expect, it } from "vitest";
import { readTerminalWorkspaceState, TERMINAL_WORKSPACES_STORAGE_KEY } from "../../src/features/terminal/terminalWorkspaceState";

function save(value: unknown) {
  localStorage.setItem(TERMINAL_WORKSPACES_STORAGE_KEY, JSON.stringify(value));
}

describe("terminal workspace lastUsedAt", () => {
  beforeEach(() => localStorage.clear());

  it("loads data saved before lastUsedAt existed, with no last-used value", () => {
    save({
      workspaces: [{ id: "w1", name: "Workspace 1", rootPath: "C:\\repo", folderPaths: ["C:\\repo"], groups: [{ id: "g1", name: "Terminal 1" }], activeGroupId: "g1" }],
      activeId: "w1",
    });
    const state = readTerminalWorkspaceState();
    expect(state.workspaces).toHaveLength(1);
    expect(state.workspaces[0].folderPaths).toEqual(["C:\\repo"]);
    expect(state.workspaces[0].lastUsedAt).toBeUndefined();
  });

  it("restores a saved lastUsedAt timestamp", () => {
    save({
      workspaces: [{ id: "w1", name: "Workspace 1", rootPath: "C:\\repo", folderPaths: ["C:\\repo"], groups: [{ id: "g1", name: "Terminal 1" }], activeGroupId: "g1", lastUsedAt: 1_800_000_000_000 }],
      activeId: "w1",
    });
    expect(readTerminalWorkspaceState().workspaces[0].lastUsedAt).toBe(1_800_000_000_000);
  });

  it("ignores a lastUsedAt that is not a finite number", () => {
    save({
      workspaces: [{ id: "w1", name: "Workspace 1", rootPath: "", folderPaths: [], groups: [{ id: "g1", name: "Terminal 1" }], activeGroupId: "g1", lastUsedAt: "yesterday" }],
      activeId: "w1",
    });
    expect(readTerminalWorkspaceState().workspaces[0].lastUsedAt).toBeUndefined();
  });

  it("drops a saved legacy Agents group so sub-agents live under their parent", () => {
    save({
      workspaces: [{ id: "w1", name: "Workspace 1", rootPath: "", folderPaths: [], groups: [{ id: "g1", name: "Terminal 1" }, { id: "agents-group-p1", name: "Agents · Main" }], activeGroupId: "agents-group-p1" }],
      activeId: "w1",
    });
    const [restored] = readTerminalWorkspaceState().workspaces;
    expect(restored.groups.map((group) => group.id)).toEqual(["g1"]);
    expect(restored.activeGroupId).toBe("g1");
  });
});
