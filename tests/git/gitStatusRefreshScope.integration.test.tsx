import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, Array<(event: { payload: unknown }) => void>>(),
  focusHandlers: [] as Array<(event: { payload: boolean }) => void>,
  isTauri: vi.fn(() => true),
  open: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    const list = tauri.listeners.get(name) ?? [];
    list.push(handler);
    tauri.listeners.set(name, list);
    return () => {};
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: vi.fn(async (handler: (event: { payload: boolean }) => void) => {
      tauri.focusHandlers.push(handler);
      return () => {};
    }),
    onCloseRequested: vi.fn(),
    destroy: vi.fn(async () => {}),
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauri.open, confirm: vi.fn(async () => true) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({ default: () => null }));

import App from "../../src/App";

const rootA = "C:\\repo";
const rootB = "D:\\other";
const state = { busyStatus: false };

function callsFor(command: string, path?: string): number {
  return tauri.invoke.mock.calls.filter(([name, args]) => name === command && (path === undefined || (args as { path?: string } | undefined)?.path === path)).length;
}

function emitFsChanged(paths: string[]) {
  for (const handler of tauri.listeners.get("workspace-fs-changed") ?? []) handler({ payload: paths });
}

async function passTime(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

function setup(folderPaths: string[]) {
  localStorage.clear();
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: folderPaths[0], folderPaths }],
    activeId: "workspace-1",
  }));
  tauri.listeners.clear();
  tauri.focusHandlers.length = 0;
  state.busyStatus = false;
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
    if (command === "git_repository_info") return { root: args?.path, branch: "develop", state: "clean" };
    if (command === "git_status") {
      if (state.busyStatus) throw "Git is busy, try again";
      return [{ path: "b.ts", kind: "modified", staged: false, unstaged: true }];
    }
    if (command === "git_remote_state") return { branch: "develop", upstream: "origin/develop", ahead: 0, behind: 0, hasRemote: true };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

async function openGitChanges(user: ReturnType<typeof userEvent.setup>, expectedCards: number) {
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Git" }));
  await waitFor(() => expect(callsFor("git_status")).toBeGreaterThanOrEqual(expectedCards));
  await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Git Changes refresh scope", () => {
  it("a HEAD change re-reads and refreshes only the repository it belongs to", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup([rootA, rootB]);
    await openGitChanges(user, 2);
    const infoBBefore = callsFor("git_repository_info", rootB);
    const statusBBefore = callsFor("git_status", rootB);

    emitFsChanged([`${rootA}\\.git\\HEAD`]);
    await passTime(400);

    expect(callsFor("git_status", rootA)).toBe(2);
    expect(callsFor("git_status", rootB)).toBe(statusBBefore);
    expect(callsFor("git_repository_info", rootB)).toBe(infoBBefore);
  });

  it("a batch with both a HEAD change and a worktree change handles both", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup([rootA]);
    await openGitChanges(user, 1);
    const infoBefore = callsFor("git_repository_info", rootA);

    emitFsChanged([`${rootA}\\.git\\refs\\heads\\main`, `${rootA}\\src\\a.ts`]);
    await passTime(400);

    expect(callsFor("git_repository_info", rootA)).toBeGreaterThan(infoBefore);
    expect(callsFor("git_status", rootA)).toBe(2);
  });

  it("a busy status read shows the inline error without a toast", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup([rootA]);
    await openGitChanges(user, 1);

    state.busyStatus = true;
    for (const handler of tauri.focusHandlers) handler({ payload: true });
    await passTime(400);

    expect(screen.getByTitle("Git is busy, try again")).toBeTruthy();
    expect(screen.queryByText("Git is busy, try again")).toBeNull();
  });
});
