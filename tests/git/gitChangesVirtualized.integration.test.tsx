import { cleanup, render, screen } from "@testing-library/react";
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

function setup(changes: Change[]) {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.git-change-view", "list");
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

afterEach(() => cleanup());

describe("Git Changes list virtualization", () => {
  it("renders only the rows near the viewport for a long change list", async () => {
    const many = Array.from({ length: 400 }, (_, index) => ({
      path: `src/f${String(index).padStart(3, "0")}.ts`, kind: "modified", staged: false, unstaged: true,
    }));
    setup(many);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByRole("button", { name: "Stage all changes" });

    const rendered = document.querySelectorAll(".change-main-row").length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(100);
    expect(document.querySelector('button[title="src/f000.ts"]')).not.toBeNull();
    expect(document.querySelector('button[title="src/f399.ts"]')).toBeNull();
  });
});
