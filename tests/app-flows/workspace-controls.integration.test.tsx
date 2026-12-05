import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect, vi  } from "vitest";
import {  chooseWorkspaceAction  } from "../shellMenus";
import {  openEditorTool, seedWorkspace, seedTwoWorkspaces, writeCalls, openNotesAndEdit, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

describe("Workspace controls placement", () => {
  it("keeps workspace management in Explorer and Help & Settings in the activity rail", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    vi.spyOn(window, "prompt").mockReturnValueOnce("Workspace 3").mockReturnValueOnce("Renamed Workspace");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);

    await user.click(screen.getByRole("tab", { name: "Editor" }));
    const explorer = document.querySelector(".tools-panel") as HTMLElement;
    const picker = within(explorer).getByRole("combobox", { name: "Active terminal workspace" });
    expect(within(explorer).getByRole("button", { name: "Workspace actions" })).toBeInTheDocument();
    const titlebar = document.querySelector(".titlebar") as HTMLElement;
    expect(within(titlebar).queryByRole("combobox", { name: "Active terminal workspace" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Help & Settings" })).not.toBeInTheDocument();

    await user.selectOptions(picker, "workspace-2");
    expect(picker).toHaveValue("workspace-2");
    await user.click(within(explorer).getByRole("button", { name: "New workspace" }));
    const createdWorkspaceOption = await within(explorer).findByRole("option", { name: "Workspace 3" });
    const createdWorkspaceId = createdWorkspaceOption.getAttribute("value");
    await chooseWorkspaceAction(user, within(explorer), "Rename workspace");
    expect(await within(explorer).findByRole("option", { name: "Renamed Workspace" })).toBeInTheDocument();
    await chooseWorkspaceAction(user, within(explorer), "Delete workspace");
    await waitFor(() => expect(within(explorer).queryByRole("option", { name: "Renamed Workspace" })).not.toBeInTheDocument());
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces.some((workspace: { id: string }) => workspace.id === createdWorkspaceId)).toBe(false));

    const tools = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(within(tools).getByRole("button", { name: "Help & Settings" })).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: "Help & Settings" }).querySelector("svg")).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: /automatic.*workspace panel/i })).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: /automatic.*workspace panel/i })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(tools).getByRole("button", { name: "Help & Settings" }));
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
    await user.click(within(explorer).getByRole("button", { name: "Workspace actions" }));
    expect(within(explorer).getByRole("menuitem", { name: "Delete workspace" })).toBeDisabled();
    expect(within(explorer).getByRole("combobox", { name: "Active terminal workspace" })).toHaveValue("workspace-1");
  });
});
describe("Workspace deletion with unsaved editor tabs", () => {
  it("warns about unsaved files and keeps the workspace and edits when cancelled", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "unsaved work");
    await chooseWorkspaceAction(user, screen, "Delete workspace");

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/unsaved changes.*notes\.txt/i);
    expect(editor).toHaveValue("unsaved work");
    expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(2);
  });

  it("drops the deleted workspace's editor state so auto-save never writes its tabs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    seedTwoWorkspaces({ autoSave: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "discard me");
    await chooseWorkspaceAction(user, screen, "Delete workspace");
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(1));

    // Well past the 1s auto-save debounce.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(writeCalls()).toHaveLength(0);
  });
});
