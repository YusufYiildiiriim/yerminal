import { describe, expect, it } from "vitest";
import {
  filterWorkspaces,
  findWorkspaceForFolder,
  isPristineWorkspace,
  formatLastUsed,
  resolveOpenFolder,
  uniqueWorkspaceName,
  type WorkspaceCandidate,
} from "../../src/features/workspace/workspaceMatch";

const CI = { caseInsensitive: true };
const CS = { caseInsensitive: false };

function candidate(id: string, folderPaths: string[], extra: Partial<WorkspaceCandidate> = {}): WorkspaceCandidate {
  return { id, name: id, rootPath: folderPaths[0] ?? "", folderPaths, ...extra };
}

describe("findWorkspaceForFolder", () => {
  it("matches a folder that equals a saved rootPath or folder", () => {
    const list = [candidate("a", ["C:/repo"]), candidate("b", ["C:/other", "C:/tools"])];
    expect(findWorkspaceForFolder("C:/repo", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("C:/tools", list, CI)).toBe("b");
  });

  it("matches a folder nested inside a saved folder", () => {
    const list = [candidate("a", ["C:/repo"])];
    expect(findWorkspaceForFolder("C:/repo/src/app", list, CI)).toBe("a");
  });

  it("does not match a sibling that only shares a name prefix", () => {
    const list = [candidate("a", ["C:/a"])];
    expect(findWorkspaceForFolder("C:/ab", list, CI)).toBeNull();
    expect(findWorkspaceForFolder("C:/ab/src", list, CI)).toBeNull();
    const other = [candidate("ab", ["C:/ab"])];
    expect(findWorkspaceForFolder("C:/a", other, CI)).toBeNull();
    expect(findWorkspaceForFolder("C:/a/x", other, CI)).toBeNull();
  });

  it("treats backslashes, forward slashes and a trailing separator as the same path", () => {
    const list = [candidate("a", ["C:/repo"])];
    expect(findWorkspaceForFolder("C:\\repo", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("C:/repo/", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("C:\\repo\\", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("C:\\repo\\src", list, CI)).toBe("a");
  });

  it("ignores case when the platform is case-insensitive, and respects case when it is not", () => {
    const list = [candidate("a", ["C:/Repo"])];
    expect(findWorkspaceForFolder("c:\\REPO", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("c:\\REPO", list, CS)).toBeNull();
    expect(findWorkspaceForFolder("C:/Repo", list, CS)).toBe("a");
  });

  it("keeps a drive root as a valid folder", () => {
    const list = [candidate("a", ["C:/"])];
    expect(findWorkspaceForFolder("C:\\", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("C:/x", list, CI)).toBe("a");
    expect(findWorkspaceForFolder("D:/x", list, CI)).toBeNull();
  });

  it("returns null when nothing matches", () => {
    expect(findWorkspaceForFolder("C:/new", [candidate("a", ["C:/repo"])], CI)).toBeNull();
    expect(findWorkspaceForFolder("C:/new", [], CI)).toBeNull();
  });

  it("prefers an exact match over a nested match even when the nested workspace was used later", () => {
    const list = [
      candidate("nested", ["C:/repo"], { lastUsedAt: 900 }),
      candidate("exact", ["C:/repo/src"], { lastUsedAt: 100 }),
    ];
    expect(findWorkspaceForFolder("C:/repo/src", list, CI)).toBe("exact");
  });

  it("picks the most recently used workspace among several exact matches", () => {
    const list = [
      candidate("old", ["C:/repo"], { lastUsedAt: 100 }),
      candidate("recent", ["C:/repo"], { lastUsedAt: 500 }),
    ];
    expect(findWorkspaceForFolder("C:/repo", list, CI)).toBe("recent");
  });

  it("picks the most recently used workspace among several nested matches", () => {
    const list = [
      candidate("first", ["C:/repo"], { lastUsedAt: 100 }),
      candidate("second", ["C:/repo/app"], { lastUsedAt: 300 }),
    ];
    expect(findWorkspaceForFolder("C:/repo/app/src", list, CI)).toBe("second");
  });

  it("falls back to list order when no candidate has last-used data", () => {
    const list = [candidate("first", ["C:/repo"]), candidate("second", ["C:/repo"])];
    expect(findWorkspaceForFolder("C:/repo", list, CI)).toBe("first");
  });

  it("treats a candidate with last-used data as more recent than one without", () => {
    const list = [candidate("untracked", ["C:/repo"]), candidate("tracked", ["C:/repo"], { lastUsedAt: 1 })];
    expect(findWorkspaceForFolder("C:/repo", list, CI)).toBe("tracked");
  });
});

describe("uniqueWorkspaceName", () => {
  it("returns the base name when it is free, ignoring case", () => {
    expect(uniqueWorkspaceName("repo", ["Workspace 1"])).toBe("repo");
    expect(uniqueWorkspaceName("repo", ["REPO"])).toBe("repo (2)");
  });

  it("numbers the name until it is unique", () => {
    expect(uniqueWorkspaceName("repo", ["repo", "repo (2)"])).toBe("repo (3)");
  });
});

describe("resolveOpenFolder", () => {
  it("opens the matching workspace when the folder belongs to one", () => {
    const list = [candidate("a", ["C:/repo"]), candidate("b", ["C:/other"])];
    expect(resolveOpenFolder("C:\\other", list, CI)).toEqual({ kind: "existing", id: "b" });
  });

  it("creates a single-folder workspace named after the folder when nothing matches", () => {
    const list = [candidate("a", ["C:/repo"])];
    expect(resolveOpenFolder("C:/work/tool-kit/", list, CI)).toEqual({ kind: "new", name: "tool-kit" });
  });

  it("makes the new workspace name unique against existing names", () => {
    const list = [{ ...candidate("a", ["C:/elsewhere"]), name: "tool-kit" }];
    expect(resolveOpenFolder("C:/work/tool-kit", list, CI)).toEqual({ kind: "new", name: "tool-kit (2)" });
  });
});

describe("filterWorkspaces", () => {
  const list = [
    { ...candidate("a", ["C:/repo"]), name: "yerminal" },
    { ...candidate("b", ["D:/Sites/HelpCenter"]), name: "HelpCenter SaaS" },
  ];

  it("returns every workspace for an empty or blank query", () => {
    expect(filterWorkspaces(list, "").map((item) => item.id)).toEqual(["a", "b"]);
    expect(filterWorkspaces(list, "   ").map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("matches names and folder paths case-insensitively", () => {
    expect(filterWorkspaces(list, "helpcenter").map((item) => item.id)).toEqual(["b"]);
    expect(filterWorkspaces(list, "SITES").map((item) => item.id)).toEqual(["b"]);
    expect(filterWorkspaces(list, "repo").map((item) => item.id)).toEqual(["a"]);
  });

  it("returns nothing when no workspace matches", () => {
    expect(filterWorkspaces(list, "zzz")).toEqual([]);
  });
});

describe("formatLastUsed", () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0);
  it("describes recent use in short relative words", () => {
    expect(formatLastUsed(now - 20_000, now)).toBe("just now");
    expect(formatLastUsed(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(formatLastUsed(now - 2 * 3_600_000, now)).toBe("2 h ago");
    expect(formatLastUsed(now - 30 * 3_600_000, now)).toBe("yesterday");
    expect(formatLastUsed(now - 5 * 86_400_000, now)).toBe("5 days ago");
  });
});

describe("isPristineWorkspace", () => {
  const empty = { folderPaths: [], rootPath: "", terminalIds: [], groups: [{ terminalIds: [] }] };
  it("is true for a workspace with no folders, terminals or editor tabs", () => {
    expect(isPristineWorkspace(empty, 0)).toBe(true);
  });
  it("is false once it has a folder, a terminal or an open editor tab", () => {
    expect(isPristineWorkspace({ ...empty, folderPaths: ["C:/repo"], rootPath: "C:/repo" }, 0)).toBe(false);
    expect(isPristineWorkspace({ ...empty, terminalIds: ["t1"], groups: [{ terminalIds: ["t1"] }] }, 0)).toBe(false);
    expect(isPristineWorkspace({ ...empty, groups: [{ terminalIds: [] }, { terminalIds: ["t2"] }] }, 0)).toBe(false);
    expect(isPristineWorkspace(empty, 2)).toBe(false);
  });
});

describe("resolveOpenFolder reuse of the active workspace", () => {
  const list = [
    { ...candidate("active", []), name: "Workspace 1" },
    { ...candidate("b", ["C:/other"]), name: "Other" },
  ];
  it("reuses the given empty workspace when no saved workspace matches, renaming it after the folder", () => {
    expect(resolveOpenFolder("C:/work/tool-kit", list, { caseInsensitive: true, reuseId: "active" })).toEqual({ kind: "reuse", id: "active", name: "tool-kit" });
  });
  it("still opens a matching saved workspace before reusing the active one", () => {
    expect(resolveOpenFolder("C:/other/src", list, { caseInsensitive: true, reuseId: "active" })).toEqual({ kind: "existing", id: "b" });
  });
  it("does not count the reused workspace's own name as taken", () => {
    const named = [{ ...candidate("active", []), name: "tool-kit" }];
    expect(resolveOpenFolder("C:/work/tool-kit", named, { caseInsensitive: true, reuseId: "active" })).toEqual({ kind: "reuse", id: "active", name: "tool-kit" });
  });
  it("creates a new workspace when no reuse id is given", () => {
    expect(resolveOpenFolder("C:/work/tool-kit", list, { caseInsensitive: true })).toEqual({ kind: "new", name: "tool-kit" });
  });
});

describe("path segments", () => {
  const repo = [candidate("a", ["C:/repo"]), candidate("o", ["C:/other"])];
  it("does not treat a parent-relative path that leaves the repo as inside it", () => {
    expect(findWorkspaceForFolder("C:/repo/../../Windows", repo, CI)).toBeNull();
  });
  it("resolves .. to the folder it names", () => {
    expect(findWorkspaceForFolder("C:/repo/../other", repo, CI)).toBe("o");
  });
  it("resolves . segments", () => {
    expect(findWorkspaceForFolder("C:/repo/./x", repo, CI)).toBe("a");
  });
  it("ignores a Windows extended-length prefix", () => {
    const B = String.fromCharCode(92);
    expect(findWorkspaceForFolder("" + B + B + "?" + B + "C:" + B + "repo" + B + "src", repo, CI)).toBe("a");
  });
  it("never goes above a drive root", () => {
    const drive = [candidate("d", ["C:/"])];
    expect(findWorkspaceForFolder("C:/../../x", drive, CI)).toBe("d");
  });
});

describe("reuse rename rule", () => {
  it("renames a reused workspace that still has an automatic default name", () => {
    const list = [{ ...candidate("active", []), name: "Workspace 3" }];
    expect(resolveOpenFolder("C:/work/tool-kit", list, { caseInsensitive: true, reuseId: "active" })).toEqual({ kind: "reuse", id: "active", name: "tool-kit" });
  });
  it("keeps a reused workspace's own name when the user chose it", () => {
    const list = [{ ...candidate("active", []), name: "My notes" }];
    expect(resolveOpenFolder("C:/work/tool-kit", list, { caseInsensitive: true, reuseId: "active" })).toEqual({ kind: "reuse", id: "active", name: "My notes" });
  });
});
