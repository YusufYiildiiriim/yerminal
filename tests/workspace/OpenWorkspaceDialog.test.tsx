import { render, screen, within, fireEvent, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenWorkspaceDialog } from "../../src/features/workspace/OpenWorkspaceDialog";
import type { TerminalWorkspace } from "../../src/features/terminal/terminalTypes";

function workspace(id: string, name: string, folderPaths: string[], extra: Partial<TerminalWorkspace> = {}): TerminalWorkspace {
  return {
    id, name, rootPath: folderPaths[0] ?? "", folderPaths, terminalIds: [], activeTerminalId: null, layout: null,
    groups: [{ id: `${id}-g`, name: "Terminal 1", terminalIds: [], activeTerminalId: null, layout: null }], activeGroupId: `${id}-g`,
    ...extra,
  };
}

const list = [
  workspace("a", "yerminal", ["C:\\dev\\yerminal", "C:\\dev\\notes"], { lastUsedAt: Date.now() - 2 * 3_600_000 }),
  workspace("b", "HelpCenter SaaS", ["D:\\Sites\\HelpCenter"]),
  workspace("c", "Videolar", ["E:\\Video"]),
];

describe("OpenWorkspaceDialog", () => {
  // The dialog is portalled into document.body, so each test unmounts it.
  afterEach(() => cleanup());

  it("is a named modal dialog listing each workspace with its folders", () => {
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Open workspace" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const options = within(dialog).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("yerminal"),
      expect.stringContaining("HelpCenter SaaS"),
      expect.stringContaining("Videolar"),
    ]);
    expect(options[0]).toHaveTextContent("C:\\dev\\yerminal");
    expect(options[0]).toHaveTextContent("2 h ago");
    expect(options[1]).not.toHaveTextContent(/ago|yesterday|just now/);
  });

  it("filters the list by the search text and says when nothing matches", async () => {
    const user = userEvent.setup();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "help");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option")).toHaveTextContent("HelpCenter SaaS");
    await user.clear(screen.getByRole("searchbox", { name: "Search workspaces" }));
    await user.type(screen.getByRole("searchbox", { name: "Search workspaces" }), "zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No workspaces match")).toBeInTheDocument();
  });

it("ties the search box to the listbox and the highlighted row through ids", async () => {
    const user = userEvent.setup();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} />);
    const search = screen.getByRole("searchbox", { name: "Search workspaces" });
    const listbox = screen.getByRole("listbox", { name: "Saved workspaces" });
    expect(listbox.id).not.toBe("");
    expect(search).toHaveAttribute("aria-controls", listbox.id);
    const first = screen.getByRole("option", { name: /yerminal/ });
    expect(first.id).not.toBe("");
    expect(search).toHaveAttribute("aria-activedescendant", first.id);
    await user.keyboard("{ArrowDown}");
    const second = screen.getByRole("option", { name: /HelpCenter/ });
    expect(search).toHaveAttribute("aria-activedescendant", second.id);
  });

  it("moves with the arrow keys and opens the highlighted workspace on Enter", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={onOpen} onClose={vi.fn()} />);
    expect(screen.getByRole("option", { name: /yerminal/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: /HelpCenter/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("option", { name: /Videolar/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}{Enter}");
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("opens a workspace when its row is clicked", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={onOpen} onClose={vi.fn()} />);
    await user.click(screen.getByRole("option", { name: /Videolar/ }));
    expect(onOpen).toHaveBeenCalledWith("c");
  });

  it("closes on Escape and returns focus to the element that opened it", async () => {
    const user = userEvent.setup();
    function Host() {
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement>(null);
      return <>
        <button ref={trigger} type="button" onClick={() => setOpen(true)}>Open workspace</button>
        {open && <OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={() => setOpen(false)} onClose={() => setOpen(false)} />}
      </>;
    }
    render(<Host />);
    const trigger = screen.getByRole("button", { name: "Open workspace" });
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("returns focus to the opener under StrictMode, where mount effects run twice", async () => {
    // StrictMode replays the mount effects. The second run must not record the search box as the opener,
    // because that box is unmounted on close and focus would fall to the body.
    const user = userEvent.setup();
    function Host() {
      const [open, setOpen] = useState(false);
      return <>
        <button type="button" onClick={() => setOpen(true)}>Open workspace</button>
        {open && <OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={() => setOpen(false)} onClose={() => setOpen(false)} />}
      </>;
    }
    render(<StrictMode><Host /></StrictMode>);
    const trigger = screen.getByRole("button", { name: "Open workspace" });
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("keeps Tab inside the dialog", async () => {
    const user = userEvent.setup();
    render(<><button type="button">Outside</button><OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} /></>);
    const dialog = screen.getByRole("dialog");
    const buttons = within(dialog).getAllByRole("button");
    buttons[buttons.length - 1].focus();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Outside" }));
  });

  it("closes on Escape pressed anywhere in the page while it is open", () => {
    const onClose = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The theme tokens are declared on .app-shell[data-theme]. A dialog portalled to document.body has none of them,
  // so its surface turned transparent and the page behind it showed through.
  it("sits inside the themed app shell so the theme tokens resolve", () => {
    render(<main className="app-shell" data-theme="ember"><OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} /></main>);
    const shell = document.querySelector(".app-shell");
    expect(screen.getByRole("dialog").closest(".app-shell")).toBe(shell);
  });

  // Reference open-workspace-dialog.html: the highlighted workspace lists its folders one per line; others do not.
  it("lists the folders of the highlighted workspace on their own lines only", () => {
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(within(options[0]).getByText("C:\\dev\\notes")).toBeInTheDocument();
    expect(within(options[1]).queryByText("D:\\Sites\\HelpCenter")).toBeNull();
  });

  it("offers a New workspace row that creates a workspace", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} onCreate={onCreate} />);
    await user.click(screen.getByRole("button", { name: /New workspace/ }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+N creates a workspace", () => {
    const onCreate = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} onCreate={onCreate} />);
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("shows the reference footer hint", () => {
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("Enter open · Ctrl+N new")).toBeInTheDocument();
  });

  // Reference open-workspace-dialog.html: every row carries Rename and Delete icons that act on that row's workspace.
  it("each row has Rename and Delete buttons that report the row's workspace", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(<OpenWorkspaceDialog workspaces={list} activeId="a" onOpen={vi.fn()} onClose={vi.fn()} onRename={onRename} onDelete={onDelete} />);
    const options = screen.getAllByRole("option");
    await user.click(within(options[1]).getByRole("button", { name: "Rename workspace" }));
    expect(onRename).toHaveBeenCalledWith("b");
    await user.click(within(options[2]).getByRole("button", { name: "Delete workspace" }));
    expect(onDelete).toHaveBeenCalledWith("c");
  });
});
