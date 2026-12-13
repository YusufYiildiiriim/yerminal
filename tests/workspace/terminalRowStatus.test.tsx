import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addTerminalFromSidebar } from "../support/terminalGroupMenu";
import { WorkspacePanel } from "../../src/features/workspace/WorkspacePanel";
import type { TerminalSession } from "../../src/features/terminal/terminalTypes";

const terminal = (id: string, exited = false): TerminalSession => ({ id, name: `Term ${id}`, shell: "powershell", shellLabel: "PowerShell", workingDirectory: "C:/work/app", exited } as TerminalSession);
const group = (id: string, name: string, terminalIds: string[]) => ({ id, name, terminalIds, activeTerminalId: terminalIds[0] ?? null, layout: null });

function panel(onAddTerminal = vi.fn()) {
  const noop = vi.fn();
  const base = {
    toolSwitch: <div />, mode: "terminal", terminalLayoutMode: "tabs", onChangeTerminalLayoutMode: noop, activeTerminalGroupName: "One",
    editorLayoutMode: "tabs", onChangeEditorLayoutMode: noop, onGoToFile: noop, onCreateEditorGroup: noop, workspaces: [], activeWorkspaceId: "w",
    onActivateWorkspace: noop, onCreateWorkspace: noop, onOpenWorkspace: noop, onOpenFolder: noop, onRenameWorkspace: noop, onDeleteWorkspace: noop,
    folders: [], activePath: "", onAdd: noop, onActivate: noop, onRemove: noop, onOpenFile: noop, onFolderContextAction: noop, refreshRequest: null,
    collapseOtherFolders: false, terminalGroups: [group("g1", "One", ["a", "b"])],
    activeTerminalGroupId: "g1", activeTerminalId: "a", terminals: [terminal("a"), terminal("b", true)], onCreateTerminalGroup: noop, onCloseTerminalGroup: noop, onDeleteTerminalGroup: noop,
    onRenameTerminalGroup: noop, onSelectTerminalGroup: noop, onSelectTerminal: noop, onAddTerminal, onAddTerminalToGroup: noop,
    onRenameTerminalName: noop, onRenameTerminal: noop, onMoveTerminal: noop, onCloseTerminal: noop,
  };
  return <WorkspacePanel {...(base as never)} />;
}
afterEach(cleanup);

describe("terminal row status and add button (#111)", () => {
  it("draws a status dot on every card with its running or exited state", () => {
    render(panel());
    const live = screen.getByRole("button", { name: "Select terminal Term a" });
    const dead = screen.getByRole("button", { name: "Select terminal Term b" });
    expect(live.querySelector(".ts-dot")).toHaveAttribute("data-status", "running");
    expect(dead.querySelector(".ts-dot")).toHaveAttribute("data-status", "exited");
    expect(within(dead).getByText(/exited/)).toBeInTheDocument();
  });

  it("adds a terminal from the group's ... menu", () => {
    const onAddTerminal = vi.fn();
    render(panel(onAddTerminal));
    expect(screen.queryByRole("button", { name: "Add terminal" })).toBeNull();
    addTerminalFromSidebar();
    expect(onAddTerminal).toHaveBeenCalledTimes(1);
  });
});
