import { describe, expect, it } from "vitest";

import { groupTerminalFolder } from "../../src/features/terminal/terminalOpenTarget";

// a terminal added from a group row opens in the group's own folder, not a prompt.
describe("group terminal folder", () => {
  it("uses the folder of the group's last terminal that has one", () => {
    const terminals = [{ id: "a", workingDirectory: "C:/x" }, { id: "b", workingDirectory: "C:/y" }];
    expect(groupTerminalFolder(["a", "b"], terminals, "C:/root")).toBe("C:/y");
  });

  it("skips terminals without a folder when looking for the group's folder", () => {
    const terminals = [{ id: "a", workingDirectory: "C:/x" }, { id: "b", workingDirectory: null }];
    expect(groupTerminalFolder(["a", "b"], terminals, "C:/root")).toBe("C:/x");
  });

  it("falls back to the workspace folder when the group has no terminal with a folder", () => {
    expect(groupTerminalFolder([], [], "C:/root")).toBe("C:/root");
    expect(groupTerminalFolder(["gone"], [], "C:/root")).toBe("C:/root");
  });

  it("gives null when there is no folder at all", () => {
    expect(groupTerminalFolder([], [], undefined)).toBeNull();
  });
});
