import { describe, expect, it } from "vitest";
import { classifyWatchPath } from "../../src/features/git/repositoryWatchPath";

const root = "C:\\repo";

describe("classifyWatchPath", () => {
  it("classifies index, HEAD, and branch refs (nested names included) as repository state", () => {
    expect(classifyWatchPath(`${root}\\.git\\index`, root)).toBe("index");
    expect(classifyWatchPath(`${root}\\.git\\HEAD`, root)).toBe("head");
    expect(classifyWatchPath(`${root}\\.git\\refs\\heads\\main`, root)).toBe("refs");
    expect(classifyWatchPath(`${root}\\.git\\refs\\heads\\feature\\login`, root)).toBe("refs");
  });

  it("ignores other Git internals, tags, and paths outside the repository", () => {
    expect(classifyWatchPath(`${root}\\.git\\objects\\ab\\cdef`, root)).toBe("ignored");
    expect(classifyWatchPath(`${root}\\.git\\packed-refs`, root)).toBe("ignored");
    expect(classifyWatchPath(`${root}\\.git\\refs\\tags\\v1`, root)).toBe("ignored");
    expect(classifyWatchPath("C:\\repo-other\\a.ts", root)).toBe("ignored");
  });

  it("treats other files in the worktree as worktree changes", () => {
    expect(classifyWatchPath(`${root}\\src\\a.ts`, root)).toBe("worktree");
  });
});
