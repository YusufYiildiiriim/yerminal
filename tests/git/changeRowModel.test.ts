import { describe, expect, it } from "vitest";
import { buildChangeTree, flattenTree, windowRange } from "../../src/features/git/changeTree";

const changes = [
  { path: "src/a.ts", kind: "modified", staged: false, unstaged: true },
  { path: "src/sub/b.ts", kind: "modified", staged: false, unstaged: true },
  { path: "root.md", kind: "modified", staged: false, unstaged: true },
];

const label = (row: ReturnType<typeof flattenTree>[number]) => (row.kind === "dir" ? `dir:${row.node.path}` : `file:${row.change.path}`);

describe("flattenTree", () => {
  it("lists folders before files, depth first, in the same order as the nested tree", () => {
    const rows = flattenTree(buildChangeTree(changes), () => true);
    expect(rows.map(label)).toEqual(["dir:src", "dir:src/sub", "file:src/sub/b.ts", "file:src/a.ts", "file:root.md"]);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2, 1, 0]);
  });

  it("hides the children of a folder that is not open", () => {
    const rows = flattenTree(buildChangeTree(changes), (node) => node.path !== "src/sub");
    expect(rows.map(label)).toEqual(["dir:src", "dir:src/sub", "file:src/a.ts", "file:root.md"]);
  });
});

describe("windowRange", () => {
  it("is empty for an empty list", () => {
    expect(windowRange(0, 31, 0, 600)).toEqual({ start: 0, end: 0 });
  });

  it("covers the viewport from the top plus overscan rows", () => {
    expect(windowRange(1000, 31, 0, 310, 2)).toEqual({ start: 0, end: 12 });
  });

  it("follows the scroll position with overscan on both sides", () => {
    expect(windowRange(1000, 31, 3100, 310, 2)).toEqual({ start: 98, end: 112 });
  });

  it("never runs past the end of the list", () => {
    expect(windowRange(10, 31, 10000, 310, 2)).toEqual({ start: 10, end: 10 });
    expect(windowRange(10, 31, 0, 600, 2)).toEqual({ start: 0, end: 10 });
  });
});
