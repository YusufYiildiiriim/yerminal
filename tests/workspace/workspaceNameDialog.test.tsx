import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkspaceNameDialog } from "../../src/features/workspace/WorkspaceNameDialog";
import { askWorkspaceName } from "../../src/features/workspace/workspaceNameStore";

afterEach(cleanup);

// a workspace name is asked in the app's own dialog, never in the WebView's window.prompt.
describe("workspace name dialog", () => {
  it("opens prefilled, and Create resolves with the trimmed name", async () => {
    const prompt = vi.spyOn(window, "prompt");
    const user = userEvent.setup();
    render(<WorkspaceNameDialog />);

    let answer: Promise<string | null> = Promise.resolve(null);
    act(() => { answer = askWorkspaceName({ title: "New workspace", initialName: "Workspace 2", confirmLabel: "Create" }); });

    const dialog = await screen.findByRole("dialog", { name: "New workspace" });
    const input = within(dialog).getByRole("textbox", { name: "Name" });
    expect(input).toHaveValue("Workspace 2");
    await user.clear(input);
    await user.type(input, "  Client  ");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await expect(answer).resolves.toBe("Client");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("Cancel and Escape resolve with null and create nothing", async () => {
    const user = userEvent.setup();
    render(<WorkspaceNameDialog />);

    let first: Promise<string | null> = Promise.resolve("x");
    act(() => { first = askWorkspaceName({ title: "New workspace", initialName: "Workspace 2", confirmLabel: "Create" }); });
    const dialog = await screen.findByRole("dialog", { name: "New workspace" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect(first).resolves.toBeNull();

    let second: Promise<string | null> = Promise.resolve("x");
    act(() => { second = askWorkspaceName({ title: "Rename workspace", initialName: "Old", confirmLabel: "Rename" }); });
    await screen.findByRole("dialog", { name: "Rename workspace" });
    await user.keyboard("{Escape}");
    await expect(second).resolves.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not create a workspace with a blank name", async () => {
    const user = userEvent.setup();
    render(<WorkspaceNameDialog />);

    act(() => { void askWorkspaceName({ title: "New workspace", initialName: "", confirmLabel: "Create" }); });
    const dialog = await screen.findByRole("dialog", { name: "New workspace" });
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "   ");
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
  });
});
