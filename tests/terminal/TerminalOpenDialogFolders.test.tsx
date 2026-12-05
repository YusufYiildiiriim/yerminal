import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalOpenDialog } from "../../src/features/terminal/TerminalOpenDialog";

afterEach(cleanup);

const groups = [{ id: "g-default", name: "Terminal 1" }];

// Directory listing fixture keyed by folder path; the mock answers list_workspace_directory from it.
const listings: Record<string, { name: string; path: string; isDir: boolean }[]> = {
  "C:\\repo": [
    { name: "project", path: "C:\\repo\\project", isDir: true },
    { name: "README.md", path: "C:\\repo\\README.md", isDir: false },
  ],
  "C:\\repo\\project": [
    { name: "ui", path: "C:\\repo\\project\\ui", isDir: true },
    { name: "src", path: "C:\\repo\\project\\src", isDir: true },
    { name: "notes.txt", path: "C:\\repo\\project\\notes.txt", isDir: false },
  ],
  "C:\\repo\\project\\ui": [],
};

beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string, args: { path: string }) => {
    if (command !== "list_workspace_directory") throw new Error(`unexpected command ${command}`);
    return (listings[args.path] ?? []).map((entry) => ({ ...entry, size: null, extension: null }));
  });
});

function renderFolders(overrides: Partial<{ onConfirm: (choice: unknown) => void }> = {}) {
  const onConfirm = overrides.onConfirm ?? vi.fn();
  render(<TerminalOpenDialog
    ask={{ folder: true, group: false }}
    folders={["C:\\repo"]}
    initialFolder="C:\\repo"
    groups={groups}
    activeGroupId="g-default"
    automaticNameFor={() => "Terminal 1"}
    onBrowse={vi.fn(async () => null)}
    onConfirm={onConfirm}
    onCancel={vi.fn()}
  />);
  return { onConfirm };
}

describe("TerminalOpenDialog subfolders (#93)", () => {
  it("loads a folder's subfolders only when it is expanded", async () => {
    const user = userEvent.setup();
    renderFolders();

    expect(tauri.invoke).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Expand C:\\repo" }));

    expect(tauri.invoke).toHaveBeenCalledWith("list_workspace_directory", { root: "C:\\repo", path: "C:\\repo" });
    expect(await screen.findByRole("radio", { name: "project" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "README.md" })).toBeNull();
  });

  it("confirms a subfolder picked from the expanded list", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderFolders();

    await user.click(screen.getByRole("button", { name: "Expand C:\\repo" }));
    await user.click(await screen.findByRole("radio", { name: "project" }));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));

    expect(onConfirm).toHaveBeenCalledWith({ folder: "C:\\repo\\project", group: null });
  });

  it("expands a nested folder and confirms it", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderFolders();

    await user.click(screen.getByRole("button", { name: "Expand C:\\repo" }));
    await user.click(await screen.findByRole("button", { name: "Expand C:\\repo\\project" }));
    await user.click(await screen.findByRole("radio", { name: "ui" }));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));

    expect(tauri.invoke).toHaveBeenCalledWith("list_workspace_directory", { root: "C:\\repo", path: "C:\\repo\\project" });
    expect(onConfirm).toHaveBeenCalledWith({ folder: "C:\\repo\\project\\ui", group: null });
  });

  it("ArrowRight expands and ArrowLeft collapses the focused folder", async () => {
    const user = userEvent.setup();
    renderFolders();

    await user.click(screen.getByRole("radio", { name: "C:\\repo" }));
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("radio", { name: "project" })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "C:\\repo" }));
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(screen.queryByRole("radio", { name: "project" })).toBeNull());
  });

  it("says so when an expanded folder has no subfolders", async () => {
    const user = userEvent.setup();
    renderFolders();

    await user.click(screen.getByRole("button", { name: "Expand C:\\repo" }));
    await user.click(await screen.findByRole("button", { name: "Expand C:\\repo\\project" }));
    await user.click(await screen.findByRole("button", { name: "Expand C:\\repo\\project\\ui" }));

    expect(await screen.findByText("No subfolders")).toBeInTheDocument();
  });
});
