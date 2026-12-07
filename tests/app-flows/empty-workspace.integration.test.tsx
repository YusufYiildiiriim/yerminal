import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { registerAppFlowHooks, rootPath } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

const paneCount = () => document.querySelectorAll(".terminal-pane-frame").length;

describe("empty workspace", () => {
  it("shows the welcome and starts no terminal or prompt on a fresh start", async () => {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Start with a folder" })).toBeInTheDocument();
    // Give any activation effect time to run before asserting that it did not.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(paneCount()).toBe(0);
    expect(screen.queryByRole("dialog", { name: "New terminal" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Start with a folder" })).toBeInTheDocument();
  });

  it("still starts a terminal for a workspace that has a folder, with defaults on", async () => {
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
      activeId: "workspace-1",
    }));
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
    render(<App />);
    await waitFor(() => expect(paneCount()).toBeGreaterThan(0));
    expect(screen.queryByRole("heading", { name: "Start with a folder" })).not.toBeInTheDocument();
  });

  it("hides the welcome once the empty workspace has a terminal", async () => {
    const user = userEvent.setup();
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "New Terminal" }));
    await waitFor(() => expect(paneCount()).toBeGreaterThan(0));
    expect(screen.queryByRole("heading", { name: "Start with a folder" })).not.toBeInTheDocument();
  });
});
