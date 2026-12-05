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
const held = { holdInfo: false, info: [] as Array<(value: unknown) => void> };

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
  held.holdInfo = false;
  held.info.length = 0;
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
    if (command === "git_repository_info") {
      if (held.holdInfo && args?.path === root) return new Promise((resolve) => { held.info.push(resolve); });
      return { root, branch: "develop", state: "clean" };
    }
    if (command === "git_status") return [{ path: "b.ts", kind: "modified", staged: false, unstaged: true }];
    if (command === "git_remote_state") return { branch: "develop", upstream: "origin/develop", ahead: 0, behind: 0, hasRemote: true };
    if (command === "list_workspace_directory") return [];
    return undefined;
  });
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("branch reads from repeated HEAD events", () => {
  it("an older branch read that resolves last does not overwrite the newer one or re-read dependents", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByText("b.ts");
    await waitFor(() => expect(tauri.listeners.get("workspace-fs-changed")?.length ?? 0).toBeGreaterThan(0));

    held.holdInfo = true;
    emitFsChanged([`${root}\\.git\\HEAD`]);
    await passTime(250);
    emitFsChanged([`${root}\\.git\\HEAD`]);
    await passTime(250);
    await waitFor(() => expect(held.info.length).toBe(2));

    const remoteBefore = callsOf("git_remote_state");
    const [first, second] = held.info;
    await act(async () => { second({ root, branch: "feature", state: "clean" }); await Promise.resolve(); });
    await passTime(50);
    expect(callsOf("git_remote_state")).toBe(remoteBefore + 1);

    await act(async () => { first({ root, branch: "develop", state: "clean" }); await Promise.resolve(); });
    await passTime(500);
    expect(callsOf("git_remote_state")).toBe(remoteBefore + 1);
  });
});
