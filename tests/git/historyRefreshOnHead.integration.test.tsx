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
/** What the backend reports for the repository; tests move HEAD or the upstream by editing it. */
const repo = { headOid: "aaaa111", upstreamOid: "uuuu111", state: "clean" };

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
  repo.headOid = "aaaa111";
  repo.upstreamOid = "uuuu111";
  repo.state = "clean";
  tauri.listeners.clear();
  tauri.focusHandlers.length = 0;
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "git_repository_info") {
      return { root, branch: "develop", state: repo.state, headOid: repo.headOid, upstreamOid: repo.upstreamOid };
    }
    if (command === "git_status") return [{ path: "b.ts", kind: "modified", staged: false, unstaged: true }];
    if (command === "git_remote_state") return { branch: "develop", upstream: "origin/develop", ahead: 0, behind: 0, hasRemote: true };
    if (command === "git_pushed_history") return { upstream: "origin/develop", commits: [] };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("history reloads only when HEAD or upstream changes", () => {
  it("a ref event that leaves HEAD and upstream unchanged does not reload an open history", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByText("b.ts");
    await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: /^History/ }));
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(1));

    emitFsChanged([`${root}\\.git\\refs\\heads\\develop`]);
    await passTime(500);
    expect(callsOf("git_repository_info")).toBeGreaterThan(1);
    expect(callsOf("git_pushed_history")).toBe(1);
  });

  it("a HEAD move reloads an open history even when the branch name is unchanged", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByText("b.ts");
    await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: /^History/ }));
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(1));

    repo.headOid = "bbbb222";
    emitFsChanged([`${root}\\.git\\HEAD`]);
    await passTime(500);
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(2));
  });

  it("an upstream move seen on the checked-out branch's ref reloads an open history", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByText("b.ts");
    await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: /^History/ }));
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(1));

    repo.upstreamOid = "uuuu222";
    emitFsChanged([`${root}\\.git\\refs\\heads\\develop`]);
    await passTime(500);
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(2));
  });

  it("a merge or rebase state change reloads an open history with the same HEAD", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByText("b.ts");
    await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: /^History/ }));
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(1));

    repo.state = "merge in progress";
    emitFsChanged([`${root}\\.git\\HEAD`]);
    await passTime(500);
    await waitFor(() => expect(callsOf("git_pushed_history")).toBe(2));
  });
});
