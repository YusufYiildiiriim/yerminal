import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { openMock, registerAppFlowHooks } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

// Paths use forward slashes: the matching normalises them, and it keeps the test strings free of escapes.
function seedWorkspaces(activeId: string) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [
      { id: "workspace-1", name: "Workspace 1", rootPath: "", folderPaths: [] },
      { id: "workspace-2", name: "Projects", rootPath: "C:/projects/alpha", folderPaths: ["C:/projects/alpha"] },
    ],
    activeId,
  }));
}

function savedWorkspaces() {
  return JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces as { id: string; name: string; folderPaths: string[] }[];
}

// A workspace without terminals asks for one on first activation. Cancel it, as a user would, so the welcome is visible.
async function dismissStartupPrompt(user: ReturnType<typeof userEvent.setup>) {
  const prompt = screen.queryByRole("dialog", { name: "New terminal" });
  if (prompt) await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
}

const picker = () => screen.getByRole("button", { name: /^Workspace / });

describe("first run welcome screen", () => {
  it("opens the saved workspace that already contains the chosen folder instead of creating one", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    openMock.mockResolvedValueOnce("C:/projects/alpha/src");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: /open folder/i }));
    await waitFor(() => expect(picker()).toHaveAttribute("data-workspace-id", "workspace-2"));
    expect(openMock).toHaveBeenCalledWith(expect.objectContaining({ directory: true }));
    expect(savedWorkspaces()).toHaveLength(2);
  });

  it("reuses the empty active workspace for a folder no saved workspace contains, renamed after the folder", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    openMock.mockResolvedValueOnce("C:/work/tool-kit");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: /open folder/i }));
    await waitFor(() => expect(savedWorkspaces()[0].name).toBe("tool-kit"));
    expect(savedWorkspaces()).toHaveLength(2);
    expect(savedWorkspaces()[0].folderPaths).toEqual(["C:/work/tool-kit"]);
    expect(picker()).toHaveAttribute("data-workspace-id", "workspace-1");
    expect(picker()).toHaveTextContent("tool-kit");
  });

  it("creates a workspace named after the folder when the active workspace already has folders", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-2");
    openMock.mockResolvedValueOnce("C:/work/tool-kit");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(picker());
    await user.click(await screen.findByRole("menuitem", { name: "Open folder…" }));
    await waitFor(() => expect(savedWorkspaces()).toHaveLength(3));
    const created = savedWorkspaces()[2];
    expect(created.name).toBe("tool-kit");
    expect(savedWorkspaces()[0].name).toBe("Workspace 1");
    await waitFor(() => expect(picker()).toHaveAttribute("data-workspace-id", created.id));
  });

  it("opens a saved workspace from the Open workspace dialog with Enter", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: "Open workspace" }));
    expect(screen.getByRole("dialog", { name: "Open workspace" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.queryByRole("dialog", { name: "Open workspace" })).not.toBeInTheDocument();
    expect(picker()).toHaveAttribute("data-workspace-id", "workspace-2");
  });

  it("New workspace in the Open workspace dialog asks for a name in the app dialog and creates it", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: "Open workspace" }));
    await user.click(within(screen.getByRole("dialog", { name: "Open workspace" })).getByRole("button", { name: /New workspace/ }));
    const naming = await screen.findByRole("dialog", { name: "New workspace" });
    const field = within(naming).getByRole("textbox", { name: "Name" });
    await user.clear(field);
    await user.type(field, "Scratch");
    await user.click(within(naming).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(savedWorkspaces().map((workspace) => workspace.name)).toContain("Scratch"));
    expect(screen.queryByRole("dialog", { name: "Open workspace" })).not.toBeInTheDocument();
  });

  it("Rename in the Open workspace dialog renames that workspace in the app dialog", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: "Open workspace" }));
    const row = within(screen.getByRole("dialog", { name: "Open workspace" })).getAllByRole("option").find((option) => option.textContent?.includes("Projects")) as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Rename workspace" }));
    const naming = await screen.findByRole("dialog", { name: "Rename workspace" });
    const field = within(naming).getByRole("textbox", { name: "Name" });
    expect(field).toHaveValue("Projects");
    await user.clear(field);
    await user.type(field, "Alpha");
    await user.click(within(naming).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(savedWorkspaces().map((workspace) => workspace.name)).toContain("Alpha"));
  });

  it("Delete in the Open workspace dialog confirms first, then removes that workspace", async () => {
    const user = userEvent.setup();
    seedWorkspaces("workspace-1");
    render(<App />);
    await dismissStartupPrompt(user);

    await user.click(await screen.findByRole("button", { name: "Open workspace" }));
    const row = within(screen.getByRole("dialog", { name: "Open workspace" })).getAllByRole("option").find((option) => option.textContent?.includes("Projects")) as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Delete workspace" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("Delete workspace \"Projects\"?");
    await user.click(within(confirm).getByRole("button", { name: "Delete workspace" }));
    await waitFor(() => expect(savedWorkspaces().map((workspace) => workspace.name)).not.toContain("Projects"));
  });
});
