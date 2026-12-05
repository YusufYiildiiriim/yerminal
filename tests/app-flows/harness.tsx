import {  cleanup, fireEvent, screen  } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  afterEach, beforeEach, vi  } from "vitest";

// Shared setup for the app-flow integration tests (split from app-flows.integration.test.tsx).
// Each flow file imports from here and calls registerAppFlowHooks() once at top level.

export function openEditorTool() {
  fireEvent.click(screen.getByRole("tab", { name: "Editor" }));
}

const tauriMocksHoisted = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  open: vi.fn(),
  listen: vi.fn(async (_event: string, _handler: (event: { payload: unknown }) => void) => () => {}),
  eventHandlers: new Map<string, (event: { payload: unknown }) => void>(),
  onFocusChanged: vi.fn(async () => () => {}),
  onCloseRequested: vi.fn(),
  unlistenCloseRequested: vi.fn(),
  destroy: vi.fn(async () => {}),
  closeRequestedHandler: null as null | ((event: { preventDefault: () => void }) => unknown),
  terminalExitHandlers: new Map<string, (sessionId: string) => void>(),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));
export const tauriMocks = tauriMocksHoisted;
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocksHoisted.invoke, isTauri: tauriMocksHoisted.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocksHoisted.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: tauriMocksHoisted.onFocusChanged, onCloseRequested: tauriMocksHoisted.onCloseRequested, destroy: tauriMocksHoisted.destroy }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauriMocksHoisted.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocksHoisted.openUrl, revealItemInDir: tauriMocksHoisted.revealItemInDir }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({ default: ({ sessionId, onExit }: { sessionId: string; onExit: (sessionId: string) => void }) => { tauriMocksHoisted.terminalExitHandlers.set(sessionId, onExit); return <div aria-label="Terminal session" />; } }));

export type InvokeArgs = Record<string, unknown>;
export const rootPath = "C:\\repo";
export const invokeMock = tauriMocks.invoke;
export const openMock = tauriMocks.open;

export function seedWorkspace(settings: Record<string, unknown> = {}) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
    activeId: "workspace-1",
  }));
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true, ...settings }));
}

export function seedTwoWorkspaces(settings: Record<string, unknown> = {}) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [
      { id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] },
      { id: "workspace-2", name: "Workspace 2", rootPath, folderPaths: [rootPath] },
    ],
    activeId: "workspace-1",
  }));
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true, ...settings }));
}

export function writeCalls() {
  return invokeMock.mock.calls.filter(([command]) => command === "write_workspace_text_file");
}

export async function openNotesAndEdit(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(await screen.findByRole("button", { name: /notes/ }));
  const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
  await user.clear(editor);
  await user.type(editor, text);
  return editor;
}

export function entriesFor(path: unknown) {
  if (path === rootPath) return [
    { name: "src", path: `${rootPath}\\src`, isDir: true, size: null, extension: null },
    { name: "notes.txt", path: `${rootPath}\\notes.txt`, isDir: false, size: 20, extension: "txt" },
    { name: "large.txt", path: `${rootPath}\\large.txt`, isDir: false, size: 1024 * 1024 + 1, extension: "txt" },
  ];
  if (path === `${rootPath}\\src`) return [
    { name: "main.ts", path: `${rootPath}\\src\\main.ts`, isDir: false, size: 12, extension: "ts" },
  ];
  return [];
}

export function defaultInvokeResult(command: string, args?: InvokeArgs): unknown {
  switch (command) {
    case "list_workspace_directory": return entriesFor(args?.path);
    case "git_repository_info": return { root: args?.path ?? rootPath, branch: "main", state: "clean" };
    case "git_status": return [{ path: "notes.txt", kind: "modified", staged: false, unstaged: true }];
    case "read_workspace_text_file": return "disk baseline";
    case "git_diff": return ["diff --git a/notes.txt b/notes.txt", "--- a/notes.txt", "+++ b/notes.txt", "@@ -1 +1 @@", "-old", "+new"].join("\n");
    default: return undefined;
  }
}

export function registerAppFlowHooks() {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => defaultInvokeResult(command, args));
    tauriMocks.isTauri.mockReturnValue(true);
    tauriMocks.listen.mockReset();
    tauriMocks.eventHandlers.clear();
    tauriMocks.listen.mockImplementation(async (event, handler) => {
      tauriMocks.eventHandlers.set(event, handler);
      return () => { if (tauriMocks.eventHandlers.get(event) === handler) tauriMocks.eventHandlers.delete(event); };
    });
    tauriMocks.onFocusChanged.mockReset();
    tauriMocks.onFocusChanged.mockImplementation(async () => () => {});
    tauriMocks.closeRequestedHandler = null;
    tauriMocks.terminalExitHandlers.clear();
    tauriMocks.unlistenCloseRequested.mockReset();
    tauriMocks.destroy.mockReset();
    tauriMocks.destroy.mockResolvedValue(undefined);
    tauriMocks.onCloseRequested.mockReset();
    tauriMocks.onCloseRequested.mockImplementation(async (handler: (event: { preventDefault: () => void }) => unknown) => {
      tauriMocks.closeRequestedHandler = handler;
      return tauriMocks.unlistenCloseRequested;
    });
    openMock.mockReset();
    openMock.mockResolvedValue([rootPath]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}
