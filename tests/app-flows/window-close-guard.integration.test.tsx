import { chooseWorkspace } from "../shellMenus";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect, vi  } from "vitest";
import {  openEditorTool, tauriMocks, seedWorkspace, seedTwoWorkspaces, openNotesAndEdit, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

describe("Native window close guard", () => {
  it("tracks an exited terminal after its workspace is no longer active", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    await chooseWorkspace(user, "Workspace 2");
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThanOrEqual(2));
    const terminalIds = [...tauriMocks.terminalExitHandlers.keys()];
    expect(terminalIds).toHaveLength(2);

    await act(async () => tauriMocks.terminalExitHandlers.get(terminalIds[1])?.(terminalIds[1]));
    await act(async () => tauriMocks.eventHandlers.get("terminal-exited")?.({ payload: terminalIds[0] }));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  async function requestClose() {
    await waitFor(() => expect(tauriMocks.closeRequestedHandler).not.toBeNull());
    const event = { preventDefault: vi.fn() };
    await act(async () => { await tauriMocks.closeRequestedHandler!(event); });
    return event;
  }

  // The close handler waits for the in-app warning; this starts it and returns the pending result.
  async function startClose() {
    await waitFor(() => expect(tauriMocks.closeRequestedHandler).not.toBeNull());
    const event = { preventDefault: vi.fn() };
    const closing = tauriMocks.closeRequestedHandler!(event);
    return { event, closing };
  }

  it("asks before stopping a running terminal when closing the window", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const { event, closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    expect(dialog).toHaveTextContent(/Running terminals \(\d\)/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => { await closing; });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith("close_terminal", expect.anything());
  });

  it("destroys the window after the user confirms stopping running terminals", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const { event, closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    expect(dialog).toHaveTextContent(/Running terminals \(\d\)/);
    await user.click(within(dialog).getByRole("button", { name: "Close anyway" }));
    await act(async () => { await closing; });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("lets the window close without prompting after the terminal has exited", async () => {
    seedWorkspace();
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    const [sessionId, onExit] = [...tauriMocks.terminalExitHandlers.entries()][0];
    await act(async () => onExit(sessionId));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("Save all and close writes the unsaved file, then closes the window", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const { event, closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    await user.click(within(dialog).getByRole("button", { name: "Save all and close" }));
    await act(async () => { await closing; });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.invoke).toHaveBeenCalledWith("write_workspace_text_file", expect.objectContaining({ content: "unsaved" }));
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("a row Save writes that file and the dialog stays open until the user closes it", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const { closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    const row = within(dialog).getByText("notes.txt").closest(".close-apps-row") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(tauriMocks.invoke).toHaveBeenCalledWith("write_workspace_text_file", expect.objectContaining({ content: "unsaved" })));
    expect(screen.getByRole("dialog", { name: "Close Yerminal?" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => { await closing; });
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("keeps the window open when closing with unsaved files is cancelled", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const { event, closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    expect(dialog).toHaveTextContent(/Unsaved files \(1\)/);
    expect(dialog).toHaveTextContent(/notes\.txt/);
    expect(dialog).toHaveTextContent(/Running terminals/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => { await closing; });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("destroys the window after the user confirms discarding unsaved files", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const { event, closing } = await startClose();
    const dialog = await screen.findByRole("dialog", { name: "Close Yerminal?" });
    await user.click(within(dialog).getByRole("button", { name: "Close anyway" }));
    await act(async () => { await closing; });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("stops listening on unmount and does not register outside Tauri", async () => {
    seedWorkspace();
    const { unmount } = render(<App />);
    await waitFor(() => expect(tauriMocks.onCloseRequested).toHaveBeenCalledTimes(1));
    unmount();
    await waitFor(() => expect(tauriMocks.unlistenCloseRequested).toHaveBeenCalledTimes(1));

    tauriMocks.onCloseRequested.mockClear();
    tauriMocks.isTauri.mockReturnValue(false);
    render(<App />);
    await act(async () => {});
    expect(tauriMocks.onCloseRequested).not.toHaveBeenCalled();
  });
});

describe("Window close guard", () => {
  function dispatchBeforeUnload() {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event;
  }

  it("blocks unloading only while an editor tab has unsaved changes", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();

    await user.click(await screen.findByRole("button", { name: /notes/ }));
    const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    await user.clear(editor);
    await user.type(editor, "edited");
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await user.clear(editor);
    await user.type(editor, "disk baseline");
    // Dirty follows the editor's edit history, as in Monaco: retyping the saved text stays unsaved until a save.
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    await user.keyboard("{Control>}s{/Control}");
    await waitFor(() => expect(dispatchBeforeUnload().defaultPrevented).toBe(false));
  });
});
