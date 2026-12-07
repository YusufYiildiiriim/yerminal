import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true), open: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: vi.fn(async () => () => {}), onCloseRequested: vi.fn(), destroy: vi.fn(async () => {}) }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauri.open, confirm: vi.fn(async () => true) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({ default: () => null }));

import App from "../../src/App";

const root = "C:\\work\\alpha";

type Change = { path: string; kind: string; staged: boolean; unstaged: boolean };

/** Serves one repository whose git_status is `changes`; discard calls are recorded by invoke. */
function setup(changes: Change[], view: "list" | "tree" = "tree") {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.git-change-view", view);
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: root, folderPaths: [root] }],
    activeId: "workspace-1",
  }));
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "attach_terminal_output") return { events: [] };
    if (command === "git_repository_info") return { root, branch: "main", state: "clean" };
    if (command === "git_status") return changes;
    if (command === "git_history") return [];
    if (command === "git_branches") return [{ name: "main", isRemote: false, isHead: true, ahead: null, behind: null }];
    if (command === "git_remote_state") return { branch: "main", upstream: "origin/main", ahead: 0, behind: 0, hasRemote: true };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

function discardCalls(command: string) {
  return tauri.invoke.mock.calls.filter(([name]) => name === command);
}

const unstagedFixture: Change[] = [
  { path: "src/a.ts", kind: "modified", staged: false, unstaged: true },
  { path: "src/sub/b.ts", kind: "modified", staged: false, unstaged: true },
  { path: "src/sub/new.txt", kind: "untracked", staged: false, unstaged: true },
  { path: "other/d.ts", kind: "modified", staged: false, unstaged: true },
  { path: "src/staged.ts", kind: "modified", staged: true, unstaged: false },
];

afterEach(() => cleanup());

describe("Git Changes discard per folder and Discard all", () => {
  it("folder discard confirms, then sends one batched call with exactly the folder's unstaged paths", async () => {
    setup(unstagedFixture);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "Discard all changes in src" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("src")).toBeInTheDocument();
    expect(within(dialog).getByText("3 files")).toBeInTheDocument();
    expect(discardCalls("git_discard_worktree_files")).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));

    await waitFor(() => expect(discardCalls("git_discard_worktree_files")).toHaveLength(1));
    const [, args] = discardCalls("git_discard_worktree_files")[0];
    expect(args).toEqual({ path: root, filePaths: ["src/a.ts", "src/sub/b.ts", "src/sub/new.txt"] });
    expect(discardCalls("git_discard_worktree_file")).toHaveLength(0);
  });

  it("Discard all confirms, then sends every unstaged path and keeps staged content out of it", async () => {
    setup(unstagedFixture, "list");
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Discard all changes…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("All changes")).toBeInTheDocument();
    expect(within(dialog).getByText("4 files")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));

    await waitFor(() => expect(discardCalls("git_discard_worktree_files")).toHaveLength(1));
    const [, args] = discardCalls("git_discard_worktree_files")[0];
    expect((args as { filePaths: string[] }).filePaths.sort()).toEqual([
      "other/d.ts", "src/a.ts", "src/sub/b.ts", "src/sub/new.txt",
    ]);
  });

  it("Cancel closes the dialog and invokes nothing", async () => {
    setup(unstagedFixture);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "Discard all changes in src" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(discardCalls("git_discard_worktree_files")).toHaveLength(0);
    expect(discardCalls("git_discard_worktree_file")).toHaveLength(0);
  });

  it("single file discard keeps using the single-file command", async () => {
    setup(unstagedFixture, "list");
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "Discard working tree changes to other/d.ts" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));

    await waitFor(() => expect(discardCalls("git_discard_worktree_file")).toHaveLength(1));
    expect(discardCalls("git_discard_worktree_file")[0][1]).toEqual({ path: root, filePath: "other/d.ts" });
    expect(discardCalls("git_discard_worktree_files")).toHaveLength(0);
  });

  it("offers no discard action anywhere in the Staged group", async () => {
    setup(unstagedFixture, "tree");
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    const staged = await screen.findByRole("region", { name: "Staged changes" });
    expect(within(staged).getByText("staged.ts")).toBeInTheDocument();
    expect(within(staged).queryAllByRole("button", { name: /discard/i })).toHaveLength(0);
  });
});
