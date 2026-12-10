import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));

import { WorkspaceFolderMenu } from "../../src/features/workspace/WorkspaceFolderMenu";

afterEach(cleanup);

function renderMenu() {
  const noop = () => undefined;
  const workspaces = [{ id: "w1", name: "Workspace 1" }] as never;
  return render(<div className="app-shell"><WorkspaceFolderMenu workspaces={workspaces} activeId="w1" folders={[]} activePath="" onActivateWorkspace={noop} onCreateWorkspace={noop} onOpenFolder={noop} onOpenWorkspace={noop} onRenameWorkspace={noop} onDeleteWorkspace={noop} onAddFolder={noop} onActivateFolder={noop} onRemoveFolder={noop} onOpenTerminalHere={noop} /><button type="button">outside</button></div>);
}

describe("WorkspaceFolderMenu popover", () => {
  it("closes on Escape and on a press outside", () => {
    renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    expect(screen.getByRole("menu", { name: "Workspace" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Workspace/ }));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(screen.getByText("outside"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
