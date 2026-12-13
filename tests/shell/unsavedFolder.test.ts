import { describe, expect, it } from "vitest";
import { unsavedFolder } from "../../src/shell/useWindowCloseGuard";

describe("unsavedFolder", () => {
  it("returns the folder of a file relative to the workspace root", () => {
    expect(unsavedFolder("C:\\repo", "C:\\repo\\src\\app\\AppShell.tsx")).toBe("src/app");
    expect(unsavedFolder("C:/repo", "C:/repo/src/app/AppShell.tsx")).toBe("src/app");
  });

  it("uses an already relative path as it is and is empty for a file at the root", () => {
    expect(unsavedFolder("C:/repo", "src/app/AppShell.tsx")).toBe("src/app");
    expect(unsavedFolder("C:/repo", "notes.txt")).toBe("");
  });
});
