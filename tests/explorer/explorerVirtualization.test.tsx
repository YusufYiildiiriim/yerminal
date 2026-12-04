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
const bigFolder = `${rootPath}\\big`;
const bigCount = 2000;
const bigEntries = Array.from({ length: bigCount }, (_, index) => {
  const name = `file-${String(index).padStart(4, "0")}.ts`;
  return { name, path: `${bigFolder}\\${name}`, isDir: false, size: 1, extension: "ts" };
});

function entriesFor(path: unknown) {
  if (path === rootPath) return [{ name: "README.md", path: `${rootPath}\\README.md`, isDir: false, size: 1, extension: "md" }, { name: "big", path: bigFolder, isDir: true, size: null, extension: null }];
  if (path === bigFolder) return bigEntries;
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
  tauriMocks.invoke.mockReset();
  tauriMocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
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

async function openExplorerWithBigFolder() {
  const user = userEvent.setup();
  const view = render(<App />);
  fireEvent.click(screen.getByRole("tab", { name: "Editor" }));
  await user.click(await screen.findByRole("button", { name: "Expand big" }));
  await screen.findByText("file-0000.ts", { selector: ".workspace-tree-name" });
  return { user, ...view };
}

describe("Explorer tree virtualization", () => {
  it("renders only a window of a 2000-entry folder instead of every row", async () => {
    const { container } = await openExplorerWithBigFolder();

    const renderedRows = container.querySelectorAll(".workspace-tree-node");
    expect(renderedRows.length).toBeLessThan(200);
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(container.querySelector(".workspace-tree-children")).toHaveAttribute("data-windowed", "true");
  });

  it("keeps the workspace root header outside the windowed rows", async () => {
    const { container } = await openExplorerWithBigFolder();

    const rootRow = container.querySelector(".workspace-root-row");
    expect(rootRow).not.toBeNull();
    expect(rootRow!.closest(".workspace-tree-children")).toBeNull();
    expect(rootRow!.querySelector(".workspace-folder-label strong")).toHaveTextContent("repo");
  });

  it("keeps focus on a rendered row when the tree drops back below the window threshold", async () => {
    const { container } = await openExplorerWithBigFolder();

    const readme = within(container).getByRole("button", { name: /README.md/ });
    readme.focus();
    expect(document.activeElement).toBe(readme);

    // Collapse the big folder by a click that does not move focus: the README row sits above the window and must keep focus.
    fireEvent.click(within(container).getByRole("button", { name: "Collapse big" }));

    expect(container.querySelectorAll(".workspace-tree-node").length).toBeLessThanOrEqual(120);
    expect(container.querySelector(".workspace-tree-children")).toHaveAttribute("data-windowed", "false");
    expect(document.activeElement).toBe(readme);
  });
});

describe("Explorer tree row height", () => {
  const styles = readFileSync(resolve(process.cwd(), "src/styles/shell-ux.css"), "utf8");

  it("uses the same row height as the explorer row CSS", async () => {
    const { TREE_ROW_HEIGHT } = await import("../../src/features/explorer/treeWindow");
    const rowRule = styles.match(/\.app-shell\[data-theme\]\s+\.workspace-tree-row\s*\{([^}]*)\}/s);
    expect(rowRule).not.toBeNull();
    const height = Number(rowRule![1].match(/(?<![\w-])height:\s*(\d+)px/)?.[1]);
    expect(height).toBeGreaterThan(0);
    expect(TREE_ROW_HEIGHT).toBe(height);
  });
});
