import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitGraphList } from "../../src/features/git/GitGraphList";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
afterEach(cleanup);

const commit = { id: "a".repeat(40), shortId: "aaaaaaaa", message: "Checked out commit", author: "Alex", timestamp: 1_700_000_000, parents: [], branches: [] };

describe("Git Graph after a detached checkout", () => {
  it("reads the HEAD history when the label is the detached marker, not a branch name", async () => {
    // The backend rejects "(detached HEAD)" as a branch; HEAD history has no branch argument.
    vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command !== "git_history") return undefined;
      if (args && "branch" in args) throw "Branch not found: (detached HEAD)";
      return [commit];
    });
    render(<GitGraphList repoPath="C:/repo" currentBranch="(detached HEAD)" onError={vi.fn()} onOpenFile={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /Checked out commit/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
