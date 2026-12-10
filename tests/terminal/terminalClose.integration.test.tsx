import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { activeGroupAction, addTerminalFromSidebar, switchToGroup } from "../support/terminalGroupMenu";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>) => undefined),
  isTauri: vi.fn(() => true),
  listen: vi.fn(async () => () => {}),
  open: vi.fn(async () => null),
  openUrl: vi.fn(async () => undefined),
  revealItemInDir: vi.fn(async () => undefined),
  terminalExitHandlers: new Map<string, (id: string) => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: mocks.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: async () => () => {}, onCloseRequested: async () => () => {}, destroy: async () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl, revealItemInDir: mocks.revealItemInDir }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: ({ sessionId, onExit }: { sessionId: string; onExit: (id: string) => void }) => {
    React.useEffect(() => {
      mocks.terminalExitHandlers.set(sessionId, onExit);
      return () => { mocks.terminalExitHandlers.delete(sessionId); };
    }, [sessionId, onExit]);
    return React.createElement("div", { "data-testid": "terminal-session", "data-session-id": sessionId },
      React.createElement("textarea", { className: "xterm-helper-textarea", "aria-label": "Mock terminal input" }));
  },
}));

const rootPath = "C:\\repo";

function seedWorkspace() {
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
    activeId: "workspace-1",
  }));
}

function terminalIds() {
  return [...document.querySelectorAll<HTMLElement>("[data-testid='terminal-session']")].map((element) => element.dataset.sessionId!);
}

function closeInvocations() {
  return mocks.invoke.mock.calls.filter(([command]) => command === "close_terminal");
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  seedWorkspace();
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "list_workspace_directory" && args?.path === rootPath) {
      return [{ name: "notes.txt", path: `${rootPath}\\notes.txt`, isDir: false, size: 14, extension: "txt" }];
    }
    if (command === "read_workspace_text_file") return "disk baseline";
    if (command === "git_repository_info") return { root: rootPath, branch: "main", state: "clean" };
    return undefined;
  });
  mocks.isTauri.mockReturnValue(true);
  mocks.terminalExitHandlers.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderWithOneTerminal() {
  render(<App />);
  await waitFor(() => expect(terminalIds()).toHaveLength(1));
  const [id] = terminalIds();
  // The mock registers its exit handler in an effect, which can run after the pane is already in the DOM.
  await waitFor(() => expect(mocks.terminalExitHandlers.has(id)).toBe(true));
  return id;
}

// The in-app close warning: Keep is the first button, the destructive choice the second.
async function answerCloseWarning(choice: "Keep" | "Close terminal") {
  const warning = await screen.findByRole("alertdialog");
  fireEvent.click(within(warning).getByRole("button", { name: choice }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
}

async function addSecondTerminal() {
  addTerminalFromSidebar();
  await waitFor(() => expect(terminalIds()).toHaveLength(2));
  return terminalIds();
}

describe("closing terminal sessions", () => {
  it("asks before closing a live terminal and cancellation preserves its PTY and UI state", async () => {
    const targetId = await renderWithOneTerminal();

    fireEvent.keyDown(screen.getByRole("main"), { key: "w", ctrlKey: true, shiftKey: true });

    const warning = await screen.findByRole("alertdialog", { name: "Close terminal session?" });
    expect(warning).toHaveTextContent(/live terminal session/i);
    expect(warning).toHaveTextContent(/running processes.*may be interrupted/i);
    await answerCloseWarning("Keep");
    expect(closeInvocations()).toHaveLength(0);
    expect(terminalIds()).toEqual([targetId]);
    expect(mocks.terminalExitHandlers.has(targetId)).toBe(true);
  });

  it("closes only the selected terminal from its tab close button after confirmation", async () => {
    await renderWithOneTerminal();
    const [targetId, remainingId] = await addSecondTerminal();
    const closeButton = document.querySelector<HTMLButtonElement>(`.terminal-pane-frame[data-terminal-id="${targetId}"] .pane-close`);
    expect(closeButton).not.toBeNull();

    fireEvent.click(closeButton!);
    await answerCloseWarning("Close terminal");

    await waitFor(() => expect(closeInvocations()).toEqual([["close_terminal", { sessionId: targetId }]]));
    await waitFor(() => expect(terminalIds()).toEqual([remainingId]));
    expect(mocks.terminalExitHandlers.has(remainingId)).toBe(true);
  });

  it("uses the same confirmation path for the terminal pane close button", async () => {
    await renderWithOneTerminal();
    const ids = await addSecondTerminal();
    const closeButton = document.querySelector<HTMLButtonElement>(".terminal-pane-frame .pane-close");
    expect(closeButton).not.toBeNull();

    fireEvent.click(closeButton!);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(closeInvocations()).toHaveLength(0);
    expect(terminalIds()).toEqual(ids);
  });

  it("does not open a second confirmation for the same terminal while one is pending", async () => {
    const targetId = await renderWithOneTerminal();
    fireEvent.keyDown(screen.getByRole("main"), { key: "w", ctrlKey: true, shiftKey: true });
    await screen.findByRole("alertdialog");
    const paneClose = document.querySelector<HTMLButtonElement>(".terminal-pane-frame[data-terminal-id=\"" + targetId + "\"] .pane-close");
    fireEvent.click(paneClose!);

    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(closeInvocations()).toHaveLength(0);
    await answerCloseWarning("Keep");
    await waitFor(() => expect(terminalIds()).toEqual([targetId]));
    expect(closeInvocations()).toHaveLength(0);
  });

  it("Escape keeps the terminal open and its process running", async () => {
    const targetId = await renderWithOneTerminal();

    fireEvent.keyDown(screen.getByRole("main"), { key: "w", ctrlKey: true, shiftKey: true });
    await screen.findByRole("alertdialog");
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(closeInvocations()).toHaveLength(0);
    expect(terminalIds()).toEqual([targetId]);
    expect(mocks.terminalExitHandlers.has(targetId)).toBe(true);
  });

  it("closes an exited terminal without an unnecessary confirmation", async () => {
    const targetId = await renderWithOneTerminal();
    const onExit = mocks.terminalExitHandlers.get(targetId);
    expect(onExit).toBeDefined();
    await act(async () => onExit?.(targetId));

    fireEvent.keyDown(screen.getByRole("main"), { key: "w", ctrlKey: true, shiftKey: true });

    await waitFor(() => expect(closeInvocations()).toEqual([["close_terminal", { sessionId: targetId }]]));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
