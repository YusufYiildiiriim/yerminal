import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect, vi  } from "vitest";
import {  openEditorTool, invokeMock, seedWorkspace, openNotesAndEdit, defaultInvokeResult, InvokeArgs, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

describe("Closing editor tabs", () => {
  it("asks before closing a dirty tab and keeps it when cancelled", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "keep me");
    await user.click(screen.getByRole("button", { name: "Close notes.txt" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(editor).toBeInTheDocument();
    expect(editor).toHaveValue("keep me");
  });

  async function openNotesAndMain(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Expand src" }));
    await user.click(await screen.findByRole("button", { name: /main/ }));
    await screen.findByRole("tab", { name: /main\.ts/ });
  }

  it("Close All asks before discarding a dirty tab, keeps it when cancelled, and still closes the clean ones", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "keep me");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /main\.ts/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close All" }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(editor).toHaveValue("keep me");
    expect(screen.queryByRole("tab", { name: /main\.ts/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /notes\.txt/ })).toBeInTheDocument();
  });

  it("Close All discards a dirty tab after confirmation and leaves the group empty", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "throw away");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /notes\.txt/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close All" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(screen.queryByRole("tab", { name: /notes\.txt/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /main\.ts/ })).toBeNull();
    expect(screen.getByText("No open files")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No file open" })).toBeInTheDocument();
  });

  it("Close Others keeps the clicked tab active and asks before discarding the dirty tab it closes", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "throw away");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /main\.ts/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close Others" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(screen.queryByRole("tab", { name: /notes\.txt/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /main\.ts/ })).toHaveAttribute("aria-selected", "true");
  });

  it("asks before closing a tab whose save is still in flight, even if its text matches the baseline", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    let finishWrite: () => void = () => {};
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "write_workspace_text_file") return new Promise<void>((resolve) => { finishWrite = resolve; });
      return defaultInvokeResult(command, args);
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "being saved");
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    expect(await screen.findByText("Saving changes…")).toBeInTheDocument();
    // Revert the text while the write is still running: the tab looks clean but the disk is about to change.
    await user.clear(editor);
    await user.type(editor, "disk baseline");
    await user.click(screen.getByRole("button", { name: "Close notes.txt" }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/still saving/i);
    expect(screen.getByRole("textbox", { name: "Edit notes.txt" })).toBeInTheDocument();

    finishWrite();
    expect(await screen.findByText("Unsaved changes", { selector: ".code-editor-statusbar span" })).toBeInTheDocument();
  });
});
