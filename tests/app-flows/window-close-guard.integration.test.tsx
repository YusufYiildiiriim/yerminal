import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect, vi  } from "vitest";
import {  openEditorTool, tauriMocks, seedWorkspace, seedTwoWorkspaces, openNotesAndEdit, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

describe("Native window close guard", () => {
  it("tracks an exited terminal after its workspace is no longer active", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    const confirm = vi.spyOn(window, "confirm");
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    await user.selectOptions(screen.getByRole("combobox", { name: "Active terminal workspace" }), "workspace-2");
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThanOrEqual(2));
    const terminalIds = [...tauriMocks.terminalExitHandlers.keys()];
    expect(terminalIds).toHaveLength(2);

    await act(async () => tauriMocks.terminalExitHandlers.get(terminalIds[1])?.(terminalIds[1]));
    await act(async () => tauriMocks.eventHandlers.get("terminal-exited")?.({ payload: terminalIds[0] }));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  async function requestClose() {
    await waitFor(() => expect(tauriMocks.closeRequestedHandler).not.toBeNull());
    const event = { preventDefault: vi.fn() };
    await act(async () => { await tauriMocks.closeRequestedHandler!(event); });
    return event;
  }

  it("asks before stopping a running terminal when closing the window", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/running terminal session.*close Yerminal/i));
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith("close_terminal", expect.anything());
  });

  it("destroys the window after the user confirms stopping running terminals", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/running terminal session.*close Yerminal/i));
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("lets the window close without prompting after the terminal has exited", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm");
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    const [sessionId, onExit] = [...tauriMocks.terminalExitHandlers.entries()][0];
    await act(async () => onExit(sessionId));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("keeps the window open when closing with unsaved files is cancelled", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/unsaved changes.*notes\.txt.*running terminal session/i);
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("destroys the window after the user confirms discarding unsaved files", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const event = await requestClose();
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
