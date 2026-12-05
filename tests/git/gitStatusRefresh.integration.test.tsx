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

const root = "C:\\repo";
const state = { hangStatus: false, headOid: "a1" };

function callsOf(command: string): number {
  return tauri.invoke.mock.calls.filter(([name]) => name === command).length;
}

function emitFsChanged(paths: string[]) {
  for (const handler of tauri.listeners.get("workspace-fs-changed") ?? []) handler({ payload: paths });
}

async function passTime(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

function setup() {
  localStorage.clear();
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: root, folderPaths: [root] }],
    activeId: "workspace-1",
  }));
  tauri.listeners.clear();
  tauri.focusHandlers.length = 0;
  state.hangStatus = false;
  state.headOid = "a1";
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "git_repository_info") return { root, branch: "develop", state: "clean", headOid: state.headOid, upstreamOid: "u1" };
    if (command === "git_status") {
      if (state.hangStatus) return new Promise(() => {});
      return [{ path: "b.ts", kind: "modified", staged: false, unstaged: true }];
    }
    if (command === "git_remote_state") return { branch: "develop", upstream: "origin/develop", ahead: 0, behind: 0, hasRemote: true };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

async function openGitChanges(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Git" }));
  await screen.findByText("b.ts");
  await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));
  await waitFor(() => expect(tauri.focusHandlers.length).toBeGreaterThan(0));
  expect(callsOf("git_status")).toBe(1);
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Git Changes status refresh pipeline", () => {
  it("refreshes after a .git/index change", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    emitFsChanged([`${root}\\.git\\index`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
  });

  it("refreshes after a .git/HEAD change", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    emitFsChanged([`${root}\\.git\\HEAD`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
  });

  it("refreshes after a worktree file change inside the repository", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    emitFsChanged([`${root}\\src\\a.ts`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
  });

  it("ignores changes outside the repository and inside .git internals other than index and HEAD", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    emitFsChanged(["C:\\repo-other\\a.ts", `${root}\\.git\\objects\\ab\\cdef`, `${root}\\.git\\packed-refs`]);
    await passTime(1000);
    expect(callsOf("git_status")).toBe(1);
  });

  it("re-reads history dependents when the checked-out branch's ref moves with a new HEAD commit", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);
    const remoteBefore = callsOf("git_remote_state");

    // The checked-out branch's tip moved: HEAD's commit changes, which is what dependents re-read on.
    state.headOid = "a2";
    emitFsChanged([`${root}\\.git\\refs\\heads\\develop`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
    expect(callsOf("git_remote_state")).toBeGreaterThan(remoteBefore);
  });

  it("does not re-read history dependents for an unrelated branch ref while HEAD is unchanged", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);
    const remoteBefore = callsOf("git_remote_state");
    const outgoingBefore = callsOf("git_outgoing_commits");

    emitFsChanged([`${root}\\.git\\refs\\heads\\feature\\login`]);
    await passTime(250);
    expect(callsOf("git_repository_info")).toBeGreaterThan(1);
    expect(callsOf("git_remote_state")).toBe(remoteBefore);
    expect(callsOf("git_outgoing_commits")).toBe(outgoingBefore);
  });

  it("keeps refreshing while watcher events never go quiet (max wait)", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    for (let i = 0; i < 10; i += 1) {
      emitFsChanged([`${root}\\src\\busy.ts`]);
      await passTime(100);
    }
    expect(callsOf("git_status")).toBeGreaterThanOrEqual(2);
  });

  it("coalesces a burst of watcher events into one git_status call", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    for (let i = 0; i < 5; i += 1) emitFsChanged([`${root}\\src\\file${i}.ts`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
  });

  it("refreshes when the window gains focus", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    for (const handler of tauri.focusHandlers) handler({ payload: true });
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
  });

  it("does not re-run remote or history reads when a stage click leaves HEAD unchanged", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);
    const remoteBefore = callsOf("git_remote_state");
    const outgoingBefore = callsOf("git_outgoing_commits");
    const historyBefore = callsOf("git_pushed_history");

    await user.click(screen.getByRole("button", { name: "Stage b.ts" }));
    await waitFor(() => expect(callsOf("git_status")).toBe(2));
    await passTime(300);

    expect(callsOf("git_remote_state")).toBe(remoteBefore);
    expect(callsOf("git_outgoing_commits")).toBe(outgoingBefore);
    expect(callsOf("git_pushed_history")).toBe(historyBefore);
  });

  it("shows the timeout error after about 15 s and recovers through Try again", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await openGitChanges(user);

    state.hangStatus = true;
    emitFsChanged([`${root}\\src\\a.ts`]);
    await passTime(250);
    expect(callsOf("git_status")).toBe(2);
    await passTime(15000);
    expect(screen.getByTitle("Git status is taking too long")).toBeTruthy();
    expect(screen.queryByText("Git status is taking too long")).toBeNull();

    state.hangStatus = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("b.ts");
    expect(screen.queryByTitle("Git status is taking too long")).toBeNull();
  });
});
