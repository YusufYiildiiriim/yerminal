import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitRepositoryChanges } from "../../src/features/git/GitRepositoryChanges";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
afterEach(cleanup);

const repoInfo = { root: "C:/repo", branch: "main", state: "clean", headOid: "a".repeat(40), upstreamOid: null };

describe("Changes row opens a diff with the repository summary for the footer", () => {
  it("passes branch and staged/changed counts as the fourth argument", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "git_status") return [
        { path: "a.ts", kind: "M", staged: true, unstaged: false },
        { path: "b.ts", kind: "M", staged: false, unstaged: true },
      ];
      if (command === "git_repository_info") return repoInfo;
      return [];
    });
    const onOpenDiff = vi.fn();
    render(<GitRepositoryChanges repoInfo={repoInfo} refreshNonce={0} onBranchChanged={vi.fn()} onOpenDiff={onOpenDiff} onOpenFile={vi.fn()} onOpenCommitFile={vi.fn()} onError={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByTitle("b.ts").length).toBeGreaterThan(0));
    const row = screen.getAllByTitle("b.ts").find((el) => el.classList.contains("change-main-row"));
    await userEvent.setup().click(row!);
    expect(onOpenDiff).toHaveBeenCalledWith("C:/repo", expect.objectContaining({ path: "b.ts" }), false, "main · 1 staged · 1 changed");
  });
});
