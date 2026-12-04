import { describe, expect, it } from "vitest";
import { flattenExplorerRows, type WorkspaceEntry } from "../../src/features/explorer/workspaceTree";

const root = "C:\repo";
const src = `${root}\src`;
const file = (path: string, name: string): WorkspaceEntry => ({ name, path, isDir: false, size: 1, extension: "ts" });
const dir = (path: string, name: string): WorkspaceEntry => ({ name, path, isDir: true, size: null, extension: null });

function state(overrides: Partial<Parameters<typeof flattenExplorerRows>[1]> = {}) {
  return {
    expandedPaths: {},
    entriesByPath: {},
    loadingPaths: {},
    errorsByPath: {},
    isLoaded: () => true,
    ...overrides,
  };
}

describe("flattenExplorerRows", () => {
  it("lists root children at depth 1 and nests expanded folders with their messages", () => {
    const rows = flattenExplorerRows(root, state({
      entriesByPath: { [root]: [dir(src, "src"), file(`${root}\a.ts`, "a.ts")], [src]: [file(`${src}\b.ts`, "b.ts")] },
      expandedPaths: { [src]: true },
    }));
    expect(rows.map((row) => (row.kind === "entry" ? row.entry.name : row.tone))).toEqual(["src", "b.ts", "a.ts"]);
    expect(rows.map((row) => (row.kind === "entry" ? row.depth : row.depth))).toEqual([1, 2, 1]);
  });

  it("puts a loading row before a folder's children, and an error row with its message", () => {
    const loading = flattenExplorerRows(root, state({
      entriesByPath: { [root]: [dir(src, "src")] },
      expandedPaths: { [src]: true },
      loadingPaths: { [src]: true },
    }));
    expect(loading.map((row) => row.kind)).toEqual(["entry", "message"]);
    expect(loading[1]).toMatchObject({ kind: "message", tone: "loading", path: src, parentPath: root, depth: 1 });

    const failed = flattenExplorerRows(root, state({
      entriesByPath: { [root]: [dir(src, "src")] },
      expandedPaths: { [src]: true },
      errorsByPath: { [src]: "Access denied" },
    }));
    expect(failed[1]).toMatchObject({ kind: "message", tone: "error", error: "Access denied", path: src });
  });

  it("shows the empty message only for a loaded folder with no children", () => {
    const empty = flattenExplorerRows(root, state({ entriesByPath: { [root]: [], }, isLoaded: (path) => path === root }));
    expect(empty).toEqual([expect.objectContaining({ kind: "message", tone: "empty", path: root, parentPath: null })]);

    const notLoaded = flattenExplorerRows(root, state({ entriesByPath: { [root]: [] }, isLoaded: () => false }));
    expect(notLoaded).toEqual([]);
  });

  it("gives every row a unique key", () => {
    const rows = flattenExplorerRows(root, state({
      entriesByPath: { [root]: [dir(src, "src")], [src]: [] },
      expandedPaths: { [src]: true },
      loadingPaths: { [src]: true },
      isLoaded: () => true,
    }));
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });
});
