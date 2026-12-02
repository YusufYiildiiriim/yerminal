import { describe, expect, it } from "vitest";
import { classifyWatchPath } from "../../src/features/git/repositoryWatchPath";

describe("classifyWatchPath with Windows verbatim prefixes", () => {
  it("matches a verbatim root against unprefixed event paths", () => {
    const root = "\\\\?\\C:\\repo";
    expect(classifyWatchPath("C:\\repo\\src\\a.ts", root)).toBe("worktree");
    expect(classifyWatchPath("C:\\repo\\.git\\index", root)).toBe("index");
    expect(classifyWatchPath("C:\\repo\\.git\\HEAD", root)).toBe("head");
    expect(classifyWatchPath("C:\\repo\\.git\\refs\\heads\\feature\\x", root)).toBe("refs");
  });

  it("matches an unprefixed root against verbatim event paths", () => {
    const root = "C:\\repo";
    expect(classifyWatchPath("\\\\?\\C:\\repo\\src\\a.ts", root)).toBe("worktree");
    expect(classifyWatchPath("\\\\?\\C:\\repo\\.git\\index", root)).toBe("index");
  });

  it("matches verbatim UNC roots and paths against plain UNC paths", () => {
    const verbatimRoot = "\\\\?\\UNC\\server\\share\\repo";
    expect(classifyWatchPath("\\\\server\\share\\repo\\.git\\HEAD", verbatimRoot)).toBe("head");
    expect(classifyWatchPath("\\\\server\\share\\repo\\src\\a.ts", verbatimRoot)).toBe("worktree");
    expect(classifyWatchPath("\\\\?\\UNC\\server\\share\\repo\\.git\\refs\\heads\\main", "\\\\server\\share\\repo")).toBe("refs");
  });

  it("keeps a sibling folder with a shared prefix outside the repository under verbatim paths", () => {
    expect(classifyWatchPath("\\\\?\\C:\\repo-other\\a.ts", "\\\\?\\C:\\repo")).toBe("ignored");
  });
});
