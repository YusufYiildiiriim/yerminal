import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  open: vi.fn(),
  listen: vi.fn(async (_event: string, _handler: (event: { payload: unknown }) => void) => () => {}),
  onFocusChanged: vi.fn(async () => () => {}),
  onCloseRequested: vi.fn(),
  destroy: vi.fn(async () => {}),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke, isTauri: tauriMocks.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: tauriMocks.onFocusChanged, onCloseRequested: tauriMocks.onCloseRequested, destroy: tauriMocks.destroy }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauriMocks.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocks.openUrl, revealItemInDir: tauriMocks.revealItemInDir }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({ default: () => <div aria-label="Terminal session" /> }));

const rootPath = "C:\\repo";
const deepFolder = "a-deeply-nested-folder-with-a-very-long-name-that-must-scroll-sideways";
const longFile = "a-really-long-file-name-that-must-stay-fully-readable-in-the-explorer.component.test.ts";

const invokeMock = tauriMocks.invoke;

function entriesFor(path: unknown) {
  if (path === rootPath) return [{ name: "src", path: `${rootPath}\\src`, isDir: true, size: null, extension: null }];
  if (path === `${rootPath}\\src`) return [{ name: deepFolder, path: `${rootPath}\\src\\${deepFolder}`, isDir: true, size: null, extension: null }];
  if (path === `${rootPath}\\src\\${deepFolder}`) return [{ name: longFile, path: `${rootPath}\\src\\${deepFolder}\\${longFile}`, isDir: false, size: 10, extension: "ts" }];
  return [];
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
    activeId: "workspace-1",
  }));
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    switch (command) {
      case "list_workspace_directory": return entriesFor(args?.path);
      case "git_repository_info": return null;
      default: return undefined;
    }
  });
  tauriMocks.isTauri.mockReturnValue(true);
  tauriMocks.listen.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Explorer tree horizontal scrolling", () => {
  it("keeps a long nested file name fully rendered inside the scrollable tree content", async () => {
    const user = userEvent.setup();
    render(<App />);
    fireEvent.click(screen.getByRole("tab", { name: "Editor" }));

    await user.click(await screen.findByRole("button", { name: "Expand src" }));
    await user.click(await screen.findByRole("button", { name: `Expand ${deepFolder}` }));

    const nameElement = await screen.findByText(longFile, { selector: ".workspace-tree-name" });
    expect(nameElement).toHaveTextContent(longFile);

    const tree = nameElement.closest<HTMLElement>(".workspace-explorer-tree");
    expect(tree).not.toBeNull();
    const content = tree!.querySelector<HTMLElement>(".workspace-explorer-tree-content");
    expect(content).not.toBeNull();
    expect(within(content!).getByText(longFile)).toBe(nameElement);
  });
});

describe("Explorer tree horizontal scrolling styles", () => {
  const styles = readFileSync(resolve(process.cwd(), "src/styles/shell-ux.css"), "utf8");

  it("sizes the tree content to the widest row so the tree scrolls instead of clipping", () => {
    expect(styles).toMatch(/\.app-shell\[data-theme\]\s+\.workspace-explorer-tree-content\s*\{[^}]*min-width:\s*100%;[^}]*width:\s*max-content;/s);
  });

  it("does not ellipsis-truncate explorer tree names", () => {
    expect(styles).toMatch(/\.app-shell\[data-theme\]\s+\.workspace-explorer-tree\s+\.workspace-tree-name\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;[^}]*white-space:\s*nowrap;/s);
  });

  it("keeps root folder rows at the visible tree width so the path ellipsizes and the remove button stays visible", () => {
    expect(styles).toMatch(/\.app-shell\[data-theme\]\s+\.workspace-explorer-tree\s*\{[^}]*container-type:\s*inline-size;/s);
    expect(styles).toMatch(/\.app-shell\[data-theme\]\s+\.workspace-explorer-tree\s+\.workspace-root-row\s*\{[^}]*width:\s*100cqw;/s);
  });
});
