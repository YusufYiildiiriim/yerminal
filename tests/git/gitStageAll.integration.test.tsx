import { cleanup, render, screen, waitFor } from "@testing-library/react";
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

/** Serves one repository whose git_status is `changes`; stage/unstage calls are recorded by invoke. */
function setup(changes: Change[]) {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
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

/** Arguments of every call to one batched command, in call order. */
function batchCalls(command: string): { path: string; filePaths: string[] }[] {
  return tauri.invoke.mock.calls
    .filter(([name]) => name === command)
    .map(([, args]) => args as { path: string; filePaths: string[] });
}

/** File paths sent to one stage command, in call order. */
function calledPaths(command: string): string[] {
  return tauri.invoke.mock.calls
    .filter(([name]) => name === command)
    .map(([, args]) => (args as { filePath: string }).filePath);
}

afterEach(() => cleanup());

describe("Git Changes group-wide stage and unstage", () => {
  it("Stage all stages every unstaged and untracked path and leaves staged files alone", async () => {
    setup([
      { path: "src/a.ts", kind: "modified", staged: false, unstaged: true },
      { path: "notes/new.txt", kind: "untracked", staged: false, unstaged: true },
      { path: "src/staged.ts", kind: "modified", staged: true, unstaged: false },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "Stage all changes" }));

    await waitFor(() => expect(batchCalls("git_stage_paths")).toHaveLength(1));
    expect(batchCalls("git_stage_paths")[0].path).toBe(root);
    expect(batchCalls("git_stage_paths")[0].filePaths.slice().sort()).toEqual(["notes/new.txt", "src/a.ts"]);
    expect(calledPaths("git_stage_file")).toEqual([]);
    expect(calledPaths("git_unstage_file")).toEqual([]);
    expect(batchCalls("git_unstage_paths")).toEqual([]);
  });

  it("Unstage all unstages every staged path and leaves unstaged files alone", async () => {
    setup([
      { path: "src/a.ts", kind: "modified", staged: false, unstaged: true },
      { path: "src/one.ts", kind: "modified", staged: true, unstaged: false },
      { path: "src/two.ts", kind: "added", staged: true, unstaged: false },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await user.click(await screen.findByRole("button", { name: "Unstage all changes" }));

    await waitFor(() => expect(batchCalls("git_unstage_paths")).toHaveLength(1));
    expect(batchCalls("git_unstage_paths")[0].path).toBe(root);
    expect(batchCalls("git_unstage_paths")[0].filePaths.slice().sort()).toEqual(["src/one.ts", "src/two.ts"]);
    expect(calledPaths("git_unstage_file")).toEqual([]);
    expect(calledPaths("git_stage_file")).toEqual([]);
    expect(batchCalls("git_stage_paths")).toEqual([]);
  });

  it("hides the group action when its group is empty", async () => {
    setup([{ path: "src/a.ts", kind: "modified", staged: false, unstaged: true }]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    await screen.findByRole("button", { name: "Stage all changes" });
    expect(screen.queryByRole("button", { name: "Unstage all changes" })).not.toBeInTheDocument();
  });
});
