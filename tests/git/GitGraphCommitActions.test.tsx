import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitGraphList } from "../../src/features/git/GitGraphList";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));

afterEach(cleanup);

const id = "a".repeat(40);
const commit = { id, shortId: "aaaaaaaa", message: "Add graph view", author: "Alex", timestamp: 1_700_000_000, parents: [], branches: [] };

async function openCommit(onChanged = vi.fn()) {
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    if (command === "git_history") return [commit];
    if (command === "git_commit_files") return [];
    return undefined;
  });
  const user = userEvent.setup();
  render(<GitGraphList repoPath="C:/repo" currentBranch="develop" onError={vi.fn()} onOpenFile={vi.fn()} onChanged={onChanged} />);
  const list = await screen.findByRole("list", { name: "Commits on all branches" });
  await user.click(await within(list).findByRole("button", { name: /Add graph view/ }));
  const details = await within(list).findByRole("region", { name: "Details for Add graph view" });
  return { user, details, onChanged };
}

describe("Git Graph commit actions: Checkout and Create branch", () => {
  it("Checkout moves HEAD to the opened commit and refreshes the panel", async () => {
    const { user, details, onChanged } = await openCommit();
    await user.click(within(details).getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("git_checkout_commit", { path: "C:/repo", commitId: id }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("Create branch asks for a name in the panel, then creates it from the commit and checks it out", async () => {
    const { user, details, onChanged } = await openCommit();
    await user.click(within(details).getByRole("button", { name: "Create branch" }));
    const name = within(details).getByRole("textbox", { name: "Branch name" });
    await user.type(name, "fix/graph");
    await user.click(within(details).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("git_create_branch", { path: "C:/repo", name: "fix/graph", from: id, checkout: true }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("an invalid branch name shows its error in the form and keeps the form open with the typed name", async () => {
    const { user, details } = await openCommit();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "git_create_branch") throw "Invalid branch name: 'bad..name'";
      if (command === "git_history") return [commit];
      if (command === "git_commit_files") return [];
      return undefined;
    });
    await user.click(within(details).getByRole("button", { name: "Create branch" }));
    await user.type(within(details).getByRole("textbox", { name: "Branch name" }), "bad..name");
    await user.click(within(details).getByRole("button", { name: "Create" }));

    expect(await within(details).findByRole("alert")).toHaveTextContent("Invalid branch name: 'bad..name'");
    expect(within(details).getByRole("textbox", { name: "Branch name" })).toHaveValue("bad..name");
    expect(within(details).getByRole("button", { name: "Create" })).toBeEnabled();
  });
});
