import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  listen: vi.fn(async () => () => {}),
  onFocusChanged: vi.fn(async () => () => {}),
  open: vi.fn(async () => null),
  revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: tauri.onFocusChanged }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauri.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: tauri.revealItemInDir }));
vi.mock("../../src/features/terminal/TerminalPane", async () => {
  const React = await import("react");
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    default: ({ sessionId }: { sessionId: string }) => {
      React.useEffect(() => { void invoke("create_terminal", { sessionId, shell: "powershell", workingDirectory: null, cols: 80, rows: 24 }); }, [sessionId]);
      return React.createElement("div", { "data-testid": "mock-terminal", "data-session-id": sessionId });
    },
  };
});

import App from "../../src/App";
import { activeGroup, activeGroupSelector } from "../support/terminalGroupMenu";
import { invoke } from "@tauri-apps/api/core";

type User = ReturnType<typeof userEvent.setup>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const selectorName = () => activeGroupSelector().querySelector(".ts-selector-name")?.textContent;
const cards = () => screen.queryAllByRole("button", { name: /^Select terminal / });
const activePaneTitle = () => document.querySelector(".terminal-pane-frame[data-active=\"true\"] .terminal-pane-title");

async function chooseGroup(user: User, name: string) {
  await user.click(screen.getByRole("button", { name: `Switch to group ${name}` }));
}

async function groupAction(user: User, item: string) {
  await user.click(within(activeGroup()).getByRole("button", { name: / group actions$/ }));
  await user.click(screen.getByRole("menuitem", { name: item }));
}

async function addTerminal(user: User, count: number) {
  await groupAction(user, "Add terminal");
  await waitFor(() => expect(screen.getAllByTestId("mock-terminal")).toHaveLength(count));
}

function seedWorkspace(extra: Record<string, unknown> = {}) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: "C:/repo", folderPaths: ["C:/repo"], ...extra }],
    activeId: "workspace-1",
  }));
}

function beforeEachSetup() {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  seedWorkspace();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command: string) => command === "attach_terminal_output" ? { events: [] } : undefined);
}

describe("terminal groups", () => {
  beforeEach(beforeEachSetup);

  it("lists every group with all its terminals and keeps live PTYs while switching, moving, and closing groups", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await screen.findByTestId("mock-terminal");

    await addTerminal(user, 2);
    await groupAction(user, "New group");
    expect(selectorName()).toBe("Terminal 2");
    await addTerminal(user, 3);
    expect(cards()).toHaveLength(3); // every group lists all its terminals

    await chooseGroup(user, "Terminal 1");
    expect(cards()).toHaveLength(3);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Select terminal Terminal 2" }));
    const menu = await screen.findByRole("menu", { name: "Terminal 2 actions" });
    await user.click(within(menu).getByRole("menuitem", { name: /^Move to / }));
    await waitFor(() => expect(cards()).toHaveLength(3));

    await groupAction(user, "Close group");
    expect(cards().length).toBeGreaterThanOrEqual(1);
    expect(invoke.mock.calls.filter(([command]) => command === "close_terminal")).toHaveLength(0);
    expect(invoke.mock.calls.filter(([command]) => command === "create_terminal")).toHaveLength(3);
  });

  it("keeps each registered workspace's groups independent when switching workspaces", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await groupAction(user, "New group");
    await groupAction(user, "Rename group");
    const renameInput = screen.getByRole("textbox", { name: "New name for terminal group Terminal 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Build tools{Enter}");
    expect(selectorName()).toBe("Build tools");
    expect(screen.getByText("2 groups · 1 terminals")).toBeInTheDocument();

    await user.click(screen.getByTitle("Workspace and folders"));
    await user.click(await screen.findByRole("menuitem", { name: "New workspace…" }));
    const nameDialog = await screen.findByRole("dialog", { name: "New workspace" });
    await user.clear(within(nameDialog).getByRole("textbox", { name: "Name" }));
    await user.type(within(nameDialog).getByRole("textbox", { name: "Name" }), "Workspace 2");
    await user.click(within(nameDialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.getByText(/^1 groups? · /)).toBeInTheDocument());

    await user.click(screen.getByTitle("Workspace and folders"));
    await user.click(await screen.findByRole("menuitem", { name: /^Workspace 1/ }));
    await waitFor(() => expect(screen.getByText("2 groups · 1 terminals")).toBeInTheDocument());
    expect(selectorName()).toBe("Build tools");
  });

  it("renames a group from the selector with Enter without changing its terminal sessions", async () => {
    const user = userEvent.setup();
    const app = render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    const before = [...document.querySelectorAll<HTMLElement>("[data-testid='mock-terminal']")].map((node) => node.dataset.sessionId);

    await groupAction(user, "Rename group");
    const input = screen.getByRole("textbox", { name: "New name for terminal group Terminal 1" });
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, "  Build tools  ");
    await user.keyboard("{Enter}");

    expect(selectorName()).toBe("Build tools");
    expect([...document.querySelectorAll<HTMLElement>("[data-testid='mock-terminal']")].map((node) => node.dataset.sessionId)).toEqual(before);
    expect(invoke.mock.calls.filter(([command]) => command === "close_terminal")).toHaveLength(0);
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem("yerminal.terminal-workspaces")!);
      expect(saved.workspaces[0].groups).toEqual([{ id: "terminal-group-default", name: "Build tools" }]);
      expect(saved.workspaces[0].activeGroupId).toBe("terminal-group-default");
    });
    const oldSessionId = before[0];
    expect(localStorage.getItem("yerminal.terminal-workspaces")).not.toContain(oldSessionId);
    app.unmount();
    render(<App />);
    await waitFor(() => expect(selectorName()).toBe("Build tools"));
    await waitFor(() => expect(invoke.mock.calls.filter(([command]) => command === "create_terminal")).toHaveLength(2));
    const restoredSessionId = document.querySelector<HTMLElement>("[data-testid='mock-terminal']")?.dataset.sessionId;
    expect(restoredSessionId).not.toBe(oldSessionId);
  });

  it("cancels a group rename with Escape and does not accept an empty name", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));

    await groupAction(user, "Rename group");
    const input = screen.getByRole("textbox", { name: "New name for terminal group Terminal 1" });
    await user.clear(input);
    await user.type(input, "Changed");
    await user.keyboard("{Escape}");
    expect(selectorName()).toBe("Terminal 1");

    await groupAction(user, "Rename group");
    const emptyInput = screen.getByRole("textbox", { name: "New name for terminal group Terminal 1" });
    await user.clear(emptyInput);
    await user.keyboard("{Enter}");
    expect(selectorName()).toBe("Terminal 1");
  });

  it("restores persisted group names and active group without reviving old PTY IDs or layouts", async () => {
    seedWorkspace({
      groups: [
        { id: "group-build", name: "Build", terminalIds: ["stale-pty"], activeTerminalId: "stale-pty", layout: { type: "terminal", sessionId: "stale-pty" } },
        { id: "group-ops", name: "Operations", terminalIds: ["stale-pty-2"], activeTerminalId: "stale-pty-2", layout: { type: "terminal", sessionId: "stale-pty-2" } },
      ],
      activeGroupId: "group-ops",
    });
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => expect(selectorName()).toBe("Operations"));
    expect(document.querySelector('[data-session-id="stale-pty"]')).toBeNull();
    expect(document.querySelector('[data-session-id="stale-pty-2"]')).toBeNull();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.objectContaining({ shell: "powershell" })));

    await chooseGroup(user, "Build");
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem("yerminal.terminal-workspaces")!);
      expect(saved.workspaces[0].activeGroupId).toBe("group-build");
      expect(saved.workspaces[0].groups).toEqual([
        { id: "group-build", name: "Build" },
        { id: "group-ops", name: "Operations" },
      ]);
    });
    expect(JSON.stringify(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces")!))).not.toContain("stale-pty");
  });

  it("falls back to the first persisted group when the active group ID is stale", async () => {
    seedWorkspace({
      rootPath: "",
      folderPaths: [],
      groups: [{ id: "group-first", name: "First" }, { id: "group-second", name: "Second" }],
      activeGroupId: "deleted-group",
    });
    render(<App />);

    await waitFor(() => expect(selectorName()).toBe("First"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces")!).workspaces[0].activeGroupId).toBe("group-first"));
  });

  it("lists the selected group's terminals as cards and selects them", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await screen.findByTestId("mock-terminal");

    await addTerminal(user, 2);
    await groupAction(user, "New group");
    await addTerminal(user, 3);
    expect(screen.getByText("2 groups · 3 terminals")).toBeInTheDocument();

    await chooseGroup(user, "Terminal 1");
    expect(selectorName()).toBe("Terminal 1");
    await user.click(screen.getByRole("button", { name: "Select terminal Terminal 2" }));
    expect(activePaneTitle()).toHaveTextContent("Terminal 2");
    expect(screen.getByRole("button", { name: "Select terminal Terminal 2" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Select terminal Terminal 2" })).toHaveClass("selected");
  });

  it("opens the terminal view when a group or terminal is selected from the sidebar", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await screen.findByTestId("mock-terminal");

    await addTerminal(user, 2);
    await groupAction(user, "New group");
    await addTerminal(user, 3);

    await user.click(screen.getByRole("tab", { name: "Editor" }));
    expect(screen.queryByRole("button", { name: / group actions$/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    await chooseGroup(user, "Terminal 1");
    expect(screen.getByRole("tab", { name: "Terminals" })).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent("Terminal · Terminal 1");

    await user.click(screen.getByRole("tab", { name: "Editor" }));
    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    await user.click(screen.getByRole("button", { name: "Select terminal Terminal 2" }));
    expect(screen.getByRole("tab", { name: "Terminals" })).toHaveAttribute("aria-selected", "true");
    expect(activePaneTitle()).toHaveTextContent("Terminal 2");
  });
});

describe("terminal right-click menus", () => {
  beforeEach(beforeEachSetup);

  async function twoGroups(user: User) {
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await groupAction(user, "New group");
    await addTerminal(user, 2);
  }

  it("suppresses the webview's native context menu everywhere", async () => {
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    expect(fireEvent.contextMenu(document.body)).toBe(false);
  });

  it("offers Rename, Move to group, Split right and Close on a terminal pane right-click", async () => {
    const user = userEvent.setup();
    await twoGroups(user);
    const pane = document.querySelector<HTMLElement>(".terminal-pane-frame[data-active='true']")!;
    expect(fireEvent.contextMenu(pane)).toBe(false);
    const menu = await screen.findByRole("menu", { name: /actions$/ });
    const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels[0]).toBe("Rename");
    expect(labels.some((label) => label?.startsWith("Move to "))).toBe(true);
    expect(labels).toContain("Split right");
    expect(labels[labels.length - 1]).toBe("Close");

    const move = within(menu).getAllByRole("menuitem").find((item) => item.textContent?.startsWith("Move to "))!;
    await user.click(move);
    await waitFor(() => expect(screen.queryByRole("menu", { name: /actions$/ })).not.toBeInTheDocument());
  });

  it("offers Rename, Move and Close when right-clicking a terminal card in the left sidebar", async () => {
    const user = userEvent.setup();
    await twoGroups(user);
    const entry = cards()[0];
    expect(fireEvent.contextMenu(entry)).toBe(false);
    const menu = await screen.findByRole("menu", { name: /actions$/ });
    const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels[0]).toBe("Rename");
    expect(labels.some((label) => label?.startsWith("Move to "))).toBe(true);
    expect(labels[labels.length - 1]).toBe("Close");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu", { name: /actions$/ })).not.toBeInTheDocument());
  });
});

describe("remembered terminal view per group", () => {
  beforeEach(beforeEachSetup);

  const visiblePanes = () => [...document.querySelectorAll<HTMLElement>(".terminal-pane-frame")].filter((pane) => pane.style.display !== "none");

  it("focuses the picked terminal, not the remembered 'all terminals' view, after visiting another group (refs #94)", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await addTerminal(user, 2);
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));

    await groupAction(user, "New group");
    await addTerminal(user, 3);
    await waitFor(() => expect(visiblePanes()).toHaveLength(1));

    await chooseGroup(user, "Terminal 1");
    await user.click(screen.getByRole("button", { name: "Select terminal bash" }));
    await waitFor(() => expect(visiblePanes()).toHaveLength(1));
    expect(activePaneTitle()).toHaveTextContent("bash");
    expect(screen.getByRole("button", { name: "Show all terminals" })).toBeInTheDocument();
  });

  it("marks the focused terminal and Escape leaves focus mode", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await addTerminal(user, 2);
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Select terminal bash" }));
    await waitFor(() => expect(visiblePanes()).toHaveLength(1));
    expect(screen.getByText("Focused")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));
    expect(screen.queryByText("Focused")).not.toBeInTheDocument();
  });

  it("remembers a group's focused terminal and restores it when coming back", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    await addTerminal(user, 2);
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Select terminal bash" }));
    await user.click(screen.getByRole("button", { name: "Select terminal Terminal 2" }));
    await user.click(screen.getByRole("button", { name: "Show all terminals" }));
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));

    await groupAction(user, "New group");
    await addTerminal(user, 3);
    await waitFor(() => expect(visiblePanes()).toHaveLength(1));
    await chooseGroup(user, "Terminal 1");
    await waitFor(() => expect(visiblePanes()).toHaveLength(2));
  });

  it("moves the sidebar active-terminal marker when switching terminals inside the same group", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId("mock-terminal");
    await addTerminal(user, 2);
    const [first, second] = cards();
    expect(second).toHaveAttribute("aria-pressed", "true");
    await user.click(first);
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(first).toHaveClass("selected");
    expect(second).toHaveAttribute("aria-pressed", "false");
    await user.click(second);
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(first).toHaveAttribute("aria-pressed", "false");
  });

  it("deletes a group with its terminals only after confirmation, from the group selector menu", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId("mock-terminal");
    await user.click(within(activeGroup()).getByRole("button", { name: / group actions$/ }));
    expect(screen.queryByRole("menuitem", { name: /^Close group/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await groupAction(user, "New group");
    await addTerminal(user, 2);

    await groupAction(user, "Close group and terminals");
    const warning = await screen.findByRole("alertdialog", { name: 'Delete group "Terminal 2"?' });
    await user.click(within(warning).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByText("2 groups · 2 terminals")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith("close_terminal", expect.anything());

    await groupAction(user, "Close group and terminals");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete group" }));
    await waitFor(() => expect(screen.getByText(/^1 groups? · /)).toBeInTheDocument());
    expect(invoke).toHaveBeenCalledWith("close_terminal", expect.anything());
  });
});
