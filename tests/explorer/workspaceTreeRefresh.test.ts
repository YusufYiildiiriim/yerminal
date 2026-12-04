import { describe, expect, it } from "vitest";
import { directoriesAffectedBy, flattenWorkspaceRows } from "../../src/features/explorer/workspaceTree";

const root = "C:\\repo";
const src = `${root}\\src`;
const deep = `${src}\\deep`;
const docs = `${root}\\docs`;
const closed = `${root}\\closed`;

describe("directoriesAffectedBy", () => {
  const expanded = { [root]: true, [src]: true, [docs]: true, [deep]: true, [closed]: false };

  it("returns only the expanded folder that directly contains a changed path", () => {
    expect(directoriesAffectedBy([`${src}\\new.ts`], expanded)).toEqual([src]);
  });

  it("refreshes the containing folder of a changed folder and the changed folder itself", () => {
    expect(directoriesAffectedBy([src], expanded)).toEqual([root, src]);
    expect(directoriesAffectedBy([`${root}\\readme.md`], expanded)).toEqual([root]);
    expect(directoriesAffectedBy([deep], expanded)).toEqual([src, deep]);
  });

  it("ignores collapsed folders and paths outside the expanded tree", () => {
    expect(directoriesAffectedBy([`${closed}\\a.txt`], expanded)).toEqual([]);
    expect(directoriesAffectedBy(["D:\\elsewhere\\a.txt"], expanded)).toEqual([]);
  });

  it("matches case-insensitively and across slash styles", () => {
    expect(directoriesAffectedBy(["C:/REPO/SRC/new.ts"], expanded)).toEqual([src]);
  });

  it("returns nothing for an empty change batch", () => {
    expect(directoriesAffectedBy([], expanded)).toEqual([]);
  });
});

describe("flattenWorkspaceRows", () => {
  const file = (path: string, name: string) => ({ name, path, isDir: false, size: 1, extension: "ts" });
  const folder = (path: string, name: string) => ({ name, path, isDir: true, size: null, extension: null });
  const entriesByPath = {
    [root]: [folder(src, "src"), file(`${root}\\a.ts`, "a.ts")],
    [src]: [file(`${src}\\lib.ts`, "lib.ts")],
  };

  it("lists expanded children depth-first with root children at depth 1", () => {
    const rows = flattenWorkspaceRows(root, entriesByPath, { [root]: true, [src]: true });
    expect(rows.map((row) => [row.entry.name, row.depth, row.parentPath])).toEqual([
      ["src", 1, root],
      ["lib.ts", 2, src],
      ["a.ts", 1, root],
    ]);
  });

  it("omits the children of collapsed folders and folders not loaded yet", () => {
    expect(flattenWorkspaceRows(root, entriesByPath, { [root]: true }).map((row) => row.entry.name)).toEqual(["src", "a.ts"]);
    expect(flattenWorkspaceRows(root, {}, { [root]: true })).toEqual([]);
  });
});
