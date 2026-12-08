import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect, vi  } from "vitest";
import { chooseWorkspace, chooseWorkspaceAction } from "../shellMenus";
import {  openEditorTool, seedWorkspace, seedTwoWorkspaces, writeCalls, openNotesAndEdit, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

/** Types the name into the app's workspace name dialog and presses its action button. */
async function answerNameDialog(user: ReturnType<typeof userEvent.setup>, name: string, action: string) {
  const dialog = await screen.findByRole("dialog", { name: /workspace/i });
  const input = within(dialog).getByRole("textbox", { name: "Name" });
  await user.clear(input);
  await user.type(input, name);
  await user.click(within(dialog).getByRole("button", { name: action }));
}

describe("Workspace controls placement", () => {
  it("keeps workspace management in Explorer and Help & Settings in the activity rail", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    render(<App />);

    const explorer = document.querySelector(".tools-panel") as HTMLElement;
    // The panel remounts when the active workspace changes, so the trigger is looked up again each time.
    const picker = () => within(explorer).getByRole("button", { name: /^Workspace / });
    expect(picker()).toBeInTheDocument();
    const titlebar = document.querySelector(".titlebar") as HTMLElement;
    expect(within(titlebar).queryByRole("button", { name: /^Workspace / })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();

    await chooseWorkspace(user, "Workspace 2");
    expect(picker()).toHaveAttribute("data-workspace-id", "workspace-2");
    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "New workspace…" }));
    await answerNameDialog(user, "Workspace 3", "Create");
    await waitFor(() => expect(picker()).toHaveTextContent("Workspace 3"));
    const createdWorkspaceId = picker().getAttribute("data-workspace-id");
    await chooseWorkspaceAction(user, within(explorer), "Rename workspace");
    await answerNameDialog(user, "Renamed Workspace", "Rename");
    await waitFor(() => expect(picker()).toHaveTextContent("Renamed Workspace"));
    await chooseWorkspaceAction(user, within(explorer), "Delete workspace");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete workspace" }));
    await waitFor(() => expect(picker()).not.toHaveTextContent("Renamed Workspace"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces.some((workspace: { id: string }) => workspace.id === createdWorkspaceId)).toBe(false));

    const tools = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(within(tools).getByRole("button", { name: "Settings" })).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: "Settings" }).querySelector("svg")).toBeInTheDocument();
    // Stitch terminals rail keeps the auto-hide toggle in the bottom group.
    expect(within(tools).getByRole("button", { name: /automatic.*workspace panel/i })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(tools).getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog.querySelector("button.settings-close")).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: /Keyboard shortcuts/ }));
    expect(within(dialog).getByRole("heading", { name: /Keyboard shortcuts/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Explorer/ }));
    expect(within(dialog).getByRole("heading", { name: "Explorer" })).toBeInTheDocument();
  });
});
describe("Workspace management safeguards in Explorer", () => {
  it("keeps the final workspace and disables its delete action", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);

    const explorer = document.querySelector(".tools-panel") as HTMLElement;
    await user.click(within(explorer).getByRole("button", { name: /^Workspace / }));
    expect(await screen.findByRole("menuitem", { name: "Close workspace" })).toBeDisabled();
    expect(within(explorer).getByRole("button", { name: /^Workspace / })).toHaveAttribute("data-workspace-id", "workspace-1");
  });
});
describe("Workspace deletion with unsaved editor tabs", () => {
  it("warns about unsaved files and keeps the workspace and edits when cancelled", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "unsaved work");
    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    await chooseWorkspaceAction(user, screen, "Delete workspace");
    const warning = await screen.findByRole("alertdialog");
    expect(warning).toHaveTextContent(/unsaved changes.*notes\.txt/i);
    await user.click(within(warning).getByRole("button", { name: "Keep" }));
    expect(editor).toHaveValue("unsaved work");
    expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(2);
  });

  it("drops the deleted workspace's editor state so auto-save never writes its tabs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    seedTwoWorkspaces({ autoSave: true });
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "discard me");
    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    await chooseWorkspaceAction(user, screen, "Delete workspace");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete workspace" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(1));

    // Well past the 1s auto-save debounce.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(writeCalls()).toHaveLength(0);
  });
});

describe("Editor and Terminal rail switching", () => {
  it("swaps only the side panel and leaves the main area on the terminal", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const { container } = render(<App />);
    const terminalArea = () => container.querySelector(".workspace-view-terminal") as HTMLElement;
    expect(terminalArea()).not.toHaveAttribute("hidden");
    await user.click(screen.getByRole("tab", { name: "Editor" }));
    expect(terminalArea()).not.toHaveAttribute("hidden");
    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    expect(terminalArea()).not.toHaveAttribute("hidden");
  });
});
