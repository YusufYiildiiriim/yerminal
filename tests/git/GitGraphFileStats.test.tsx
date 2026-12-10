import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitGraphList } from "../../src/features/git/GitGraphList";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));

afterEach(cleanup);

const commit = { id: "a".repeat(40), shortId: "aaaaaaaa", message: "Edit notes", author: "Alex", timestamp: 1_700_000_000, parents: [], branches: [] };

describe("Git Graph: each changed file shows its added and removed lines", () => {
  it("shows +N and −N beside the file in an opened commit", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "git_history") return [commit];
      if (command === "git_commit_files") return [{ path: "notes.txt", kind: "modified", additions: 2, deletions: 1 }];
      return undefined;
    });
    const user = userEvent.setup();
    render(<GitGraphList repoPath="C:/repo" currentBranch="develop" onError={vi.fn()} onOpenFile={vi.fn()} />);
    const list = await screen.findByRole("list", { name: "Commits on all branches" });
    await user.click(await within(list).findByRole("button", { name: /Edit notes/ }));
    const row = await within(list).findByRole("button", { name: "notes.txt" });
    expect(within(row).getByText("+2 −1")).toBeInTheDocument();
  });
});
