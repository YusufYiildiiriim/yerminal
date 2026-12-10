import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitGraphList } from "../../src/features/git/GitGraphList";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
afterEach(cleanup);

const commit = { id: "a".repeat(40), shortId: "aaaaaaaa", message: "Release 0.4.4", author: "Alex", timestamp: 1_700_000_000, parents: [], branches: ["develop", "origin/develop", "tag: v0.4.4"] };

describe("Git Graph ref chips: branches and tags on the commit row", () => {
  it("shows the local branch, remote-tracking branch and tag as chips on the commit row", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => (command === "git_history" ? [commit] : undefined));
    render(<GitGraphList repoPath="C:/repo" currentBranch="develop" onError={vi.fn()} onOpenFile={vi.fn()} />);
    const row = await screen.findByRole("button", { name: /Release 0.4.4/ });
    expect(within(row).getByText("develop")).toHaveClass("gg-ref", "is-local");
    expect(within(row).getByText("origin/develop")).toHaveClass("gg-ref", "is-remote");
    expect(within(row).getByText("v0.4.4")).toHaveClass("gg-ref", "is-tag");
  });
});
