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

const root = "C:\\repo";
type Status = { path: string; kind: string; staged: boolean; unstaged: boolean };
type Remote = { branch: string | null; upstream: string | null; ahead: number; behind: number; hasRemote: boolean };

const pushed = { id: "e".repeat(40), shortId: "eeeeeee", message: "Pushed work", author: "Test", timestamp: 1700000000, parents: [], branches: [] };
const outgoing = { id: "d".repeat(40), shortId: "ddddddd", message: "Pending", author: "Test", timestamp: 1700000100, parents: [], branches: [] };

function setup(statuses: Status[], remote: Remote) {
  localStorage.clear();
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: root, folderPaths: [root] }],
    activeId: "workspace-1",
  }));
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "git_repository_info") return { root, branch: "develop", state: "clean" };
    if (command === "git_status") return statuses;
    if (command === "git_remote_state") return remote;
    if (command === "git_outgoing_commits") return [outgoing];
    if (command === "git_pushed_history") return { upstream: "origin/develop", commits: [pushed] };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

async function openGit(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Git" }));
}

afterEach(() => cleanup());

const published: Remote = { branch: "develop", upstream: "origin/develop", ahead: 1, behind: 0, hasRemote: true };
const statuses: Status[] = [
  { path: "a.ts", kind: "modified", staged: true, unstaged: false },
  { path: "b.ts", kind: "modified", staged: false, unstaged: true },
];

describe("Git Changes sections as one segment", () => {
  it("shows Changes, Outgoing and History as tabs with counts, and only the selected section", async () => {
    const user = userEvent.setup();
    setup(statuses, published);
    await openGit(user);

    const tablist = await screen.findByRole("tablist", { name: "Git Changes sections" });
    expect(within(tablist).getByRole("tab", { name: /^Changes \(2\)$/ })).toHaveAttribute("aria-selected", "true");
    expect(within(tablist).getByRole("tab", { name: /^Outgoing \(1\)$/ })).toHaveAttribute("aria-selected", "false");
    expect(within(tablist).getByRole("tab", { name: /^History$/ })).toHaveAttribute("aria-selected", "false");

    expect(await screen.findByRole("region", { name: "Staged changes" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Changes" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Outgoing commits" })).toBeNull();
    expect(screen.queryByRole("region", { name: "History" })).toBeNull();
  });

  it("switches to Outgoing and hides the change groups", async () => {
    const user = userEvent.setup();
    setup(statuses, published);
    await openGit(user);
    const tablist = await screen.findByRole("tablist", { name: "Git Changes sections" });

    await user.click(within(tablist).getByRole("tab", { name: /^Outgoing/ }));

    expect(await screen.findByRole("region", { name: "Outgoing commits" })).toBeInTheDocument();
    expect(within(tablist).getByRole("tab", { name: /^Outgoing/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "Staged changes" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Changes" })).toBeNull();
  });

  it("opens History already expanded, without a second toggle", async () => {
    const user = userEvent.setup();
    setup(statuses, published);
    await openGit(user);
    const tablist = await screen.findByRole("tablist", { name: "Git Changes sections" });

    await user.click(within(tablist).getByRole("tab", { name: /^History$/ }));

    const history = await screen.findByRole("region", { name: "History" });
    await waitFor(() => expect(within(history).getByRole("list", { name: "Pushed commits" })).toBeInTheDocument());
    expect(history.querySelector(".hist-toggle")).toBeNull();
    expect(screen.queryByRole("region", { name: "Changes" })).toBeNull();
  });

  it("moves between tabs with Arrow, Home and End keys, wrapping at both ends", async () => {
    const user = userEvent.setup();
    setup(statuses, published);
    await openGit(user);
    const tablist = await screen.findByRole("tablist", { name: "Git Changes sections" });
    const changesTab = within(tablist).getByRole("tab", { name: /^Changes/ });

    changesTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(within(tablist).getByRole("tab", { name: /^Outgoing/ })).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(within(tablist).getByRole("tab", { name: /^Outgoing/ }));

    await user.keyboard("{End}");
    expect(within(tablist).getByRole("tab", { name: /^History$/ })).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(within(tablist).getByRole("tab", { name: /^History$/ }));

    await user.keyboard("{Home}");
    expect(changesTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(changesTab);

    await user.keyboard("{ArrowLeft}");
    expect(within(tablist).getByRole("tab", { name: /^History$/ })).toHaveAttribute("aria-selected", "true");
  });

  it("counts a path once in the Changes tab when it is both staged and unstaged", async () => {
    const user = userEvent.setup();
    setup([{ path: "both.ts", kind: "modified", staged: true, unstaged: true }], published);
    await openGit(user);
    const tablist = await screen.findByRole("tablist", { name: "Git Changes sections" });

    expect(within(tablist).getByRole("tab", { name: /^Changes \(1\)$/ })).toBeInTheDocument();
  });
});
