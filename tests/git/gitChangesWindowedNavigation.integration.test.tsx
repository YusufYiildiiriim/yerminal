import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true), open: vi.fn(async () => null), rowListRenders: 0 }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: vi.fn(async () => () => {}), onCloseRequested: vi.fn(), destroy: vi.fn(async () => {}) }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauri.open, confirm: vi.fn(async () => true) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));
vi.mock("../../src/features/terminal/TerminalPane", () => ({ default: () => null }));
// Counts every render of a change list (the row renderer runs inside it), without changing its output.
vi.mock("../../src/features/git/VirtualRows", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/features/git/VirtualRows")>();
  return {
    ...actual,
    VirtualRows: (props: Parameters<typeof actual.VirtualRows>[0]) => {
      tauri.rowListRenders += 1;
      return actual.VirtualRows(props);
    },
  };
});

import App from "../../src/App";

const root = "C:\\work\\alpha";

type Change = { path: string; kind: string; staged: boolean; unstaged: boolean };

function setup(changes: Change[], view: "list" | "tree") {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.git-change-view", view);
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

/** One staged file (so the commit box shows) and 150 unstaged files in folder "big", plus one in "small". */
const fixture: Change[] = [
  { path: "src/staged.ts", kind: "modified", staged: true, unstaged: false },
  { path: "small/x.ts", kind: "modified", staged: false, unstaged: true },
  ...Array.from({ length: 150 }, (_, index) => ({
    path: `big/f${String(index).padStart(3, "0")}.ts`, kind: "modified", staged: false, unstaged: true,
  })),
];

const rowFor = (path: string) => document.querySelector(`button.change-main-row[title="${path}"]`);

afterEach(() => cleanup());

describe("Git Changes commit box isolation", () => {
  it("typing in the commit message does not re-render the change list", async () => {
    setup(fixture, "tree");
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));
    const box = await screen.findByRole("textbox", { name: "Commit message" });

    // Focus directly: a click in jsdom moves focus to the body here, which is a harness limit, not the commit box.
    box.focus();
    const before = tauri.rowListRenders;
    await user.keyboard("fix parser");
    expect(box).toHaveValue("fix parser");
    expect(tauri.rowListRenders - before).toBe(0);
  });
});

describe("Git Changes windowed folder and keyboard navigation", () => {
  it("expands and collapses a folder in a windowed list and keeps keyboard focus on rendered rows", async () => {
    setup(fixture, "tree");
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Git" }));

    const toggle = await screen.findByRole("button", { name: "Collapse folder big" });
    expect(document.querySelectorAll(".change-main-row").length).toBeLessThan(100);
    expect(rowFor("big/f000.ts")).not.toBeNull();
    expect(rowFor("big/f149.ts")).toBeNull();

    toggle.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Expand folder big" })).toHaveAttribute("aria-expanded", "false");
    expect(rowFor("big/f000.ts")).toBeNull();
    expect(rowFor("small/x.ts")).not.toBeNull();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Collapse folder big" })).toHaveAttribute("aria-expanded", "true");
    expect(rowFor("big/f000.ts")).not.toBeNull();
    expect(rowFor("big/f149.ts")).toBeNull();

    // Tab from the first rendered row reaches its own stage action: focus lands on a rendered row.
    const first = rowFor("big/f000.ts") as HTMLElement;
    first.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Stage big/f000.ts" }));
    expect(document.body.contains(document.activeElement)).toBe(true);

    // Focus the last rendered row: Tab moves on to its action, not to a row that was never rendered.
    const rendered = Array.from(document.querySelectorAll<HTMLElement>(".change-virtual-list button.change-main-row"));
    const last = rendered[rendered.length - 1];
    last.focus();
    await user.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Stage ${last.getAttribute("title")}`);
  });
});
