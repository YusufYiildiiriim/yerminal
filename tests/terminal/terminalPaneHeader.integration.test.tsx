import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  return {
    default: ({ sessionId }: { sessionId: string }) => React.createElement("div", { "data-testid": "mock-terminal", "data-session-id": sessionId }),
  };
});

import App from "../../src/App";
import { invoke } from "@tauri-apps/api/core";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderWithTwoTerminals() {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByTestId("mock-terminal");
  await user.click(screen.getByRole("button", { name: "Add terminal" }));
  await waitFor(() => expect(screen.getAllByTestId("mock-terminal")).toHaveLength(2));
  return user;
}

function paneTitle(name: string) {
  const title = Array.from(document.querySelectorAll<HTMLElement>(".terminal-pane-title")).find((element) => element.textContent === name);
  if (!title) throw new Error("No pane titled " + name);
  return title;
}

function openPaneMenu(name: string) {
  fireEvent.contextMenu(paneTitle(name).closest("[data-terminal-id]") as HTMLElement);
}

function paneCount() {
  return screen.getAllByTestId("mock-terminal").length;
}

describe("terminal pane header", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: "C:/repo", folderPaths: ["C:/repo"] }],
      activeId: "workspace-1",
    }));
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (command: string) => command === "attach_terminal_output" ? { events: [] } : undefined);
  });

  it("no longer renders the terminal tab strip or the Active status label", async () => {
    await renderWithTwoTerminals();
    expect(screen.queryByRole("tablist", { name: "Terminal sessions" })).not.toBeInTheDocument();
    expect(document.querySelector(".terminal-session-toolbar")).toBeNull();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  });

  it("opens the pane menu on right-click with Rename, Split right and Close, and hides Move to group with one group", async () => {
    const user = await renderWithTwoTerminals();
    openPaneMenu("Terminal 2");
    const menu = screen.getByRole("menu", { name: "Terminal 2 actions" });
    expect(within(menu).getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Move to group" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Split right" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Close" })).toBeInTheDocument();
  });

  it("renames a pane from the menu, saving on Enter", async () => {
    const user = await renderWithTwoTerminals();
    openPaneMenu("Terminal 2");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByRole("textbox", { name: "New name for Terminal 2" });
    await user.clear(input);
    await user.type(input, "Build{Enter}");
    expect(screen.queryByRole("textbox", { name: /New name for/ })).not.toBeInTheDocument();
    expect(paneTitle("Build")).toBeInTheDocument();
  });

  it("double-clicking the pane name starts a rename that Escape cancels", async () => {
    const user = await renderWithTwoTerminals();
    await user.dblClick(paneTitle("Terminal 2"));
    const input = screen.getByRole("textbox", { name: "New name for Terminal 2" });
    await user.clear(input);
    await user.type(input, "Scratch{Escape}");
    expect(screen.queryByRole("textbox", { name: /New name for/ })).not.toBeInTheDocument();
    expect(paneTitle("Terminal 2")).toBeInTheDocument();
  });

  it("saves a double-click rename when the field loses focus", async () => {
    const user = await renderWithTwoTerminals();
    await user.dblClick(paneTitle("Terminal 2"));
    const input = screen.getByRole("textbox", { name: "New name for Terminal 2" });
    await user.clear(input);
    await user.type(input, "Logs");
    fireEvent.blur(input);
    expect(screen.queryByRole("textbox", { name: /New name for/ })).not.toBeInTheDocument();
    expect(paneTitle("Logs")).toBeInTheDocument();
  });

  it("moves a pane to another group from the Move to group submenu", async () => {
    const user = await renderWithTwoTerminals();
    await user.click(screen.getByRole("button", { name: "Choose terminal group" }));
    await user.click(screen.getByRole("menuitem", { name: "New group" }));
    await user.click(screen.getByRole("button", { name: "Add terminal" }));
    await waitFor(() => expect(screen.getAllByTestId("mock-terminal")).toHaveLength(3));
    await user.click(screen.getByRole("button", { name: "Choose terminal group" }));
    await user.click(screen.getByRole("menuitem", { name: "Terminal 1" }));

    openPaneMenu("Terminal 2");
    const menu = screen.getByRole("menu", { name: "Terminal 2 actions" });
    const targets = within(menu).getAllByRole("menuitem", { name: /^Move to / });
    expect(targets).toHaveLength(1);
    await user.click(targets[0]);

    // Moving a pane activates the destination group, which already holds Terminal 3.
    await waitFor(() => expect(document.querySelectorAll(".terminal-pane-title")).toHaveLength(2));
    expect(paneTitle("Terminal 2")).toBeInTheDocument();
  });

  it("Split right creates a new terminal next to the pane", async () => {
    const user = await renderWithTwoTerminals();
    const before = paneCount();
    openPaneMenu("Terminal 2");
    await user.click(screen.getByRole("menuitem", { name: "Split right" }));
    await waitFor(() => expect(paneCount()).toBe(before + 1));
  });

  it("Close from the pane menu closes that terminal after confirmation", async () => {
    const user = await renderWithTwoTerminals();
    openPaneMenu("Terminal 2");
    await user.click(screen.getByRole("menuitem", { name: "Close" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Close terminal" }));
    await waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "close_terminal")).toBe(true));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
