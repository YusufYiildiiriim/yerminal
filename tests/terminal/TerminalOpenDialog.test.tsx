import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalOpenDialog } from "../../src/features/terminal/TerminalOpenDialog";

afterEach(cleanup);

const groups = [
  { id: "g-default", name: "Terminal 1" },
  { id: "g-api", name: "API" },
];

function renderDialog(overrides: Partial<Parameters<typeof TerminalOpenDialog>[0]> = {}) {
  const props = {
    ask: { folder: true, group: true },
    folders: ["C:\\repo", "C:\\recent"],
    initialFolder: "C:\\repo",
    groups,
    activeGroupId: "g-default",
    automaticNameFor: () => "Terminal 1",
    onBrowse: vi.fn(async () => null),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<TerminalOpenDialog {...props} />);
  return props;
}

describe("TerminalOpenDialog", () => {
  it("asks for the folder, with Open in a new group off and no group list", () => {
    renderDialog();
    expect(screen.getByRole("dialog", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "C:\\repo" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "C:\\recent" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Open in a new group" })).not.toBeChecked();
    expect(screen.queryByRole("radio", { name: "API" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "New group name" })).toBeNull();
  });

  it("confirms the chosen folder; with the box off the active group is used", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.click(screen.getByRole("radio", { name: "C:\\recent" }));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith({ folder: "C:\\recent", group: null });
  });

  it("confirms a new group when Open in a new group is checked", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.click(screen.getByRole("checkbox", { name: "Open in a new group" }));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith({ folder: "C:\\repo", group: { kind: "new", name: "" } });
  });

  it("cancel and Escape close without opening a terminal", async () => {
    const user = userEvent.setup();
    const props = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");

    expect(props.onCancel).toHaveBeenCalledTimes(2);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it("adds a browsed folder to the list and selects it", async () => {
    const user = userEvent.setup();
    const props = renderDialog({ onBrowse: vi.fn(async () => "D:\\picked") });

    await user.click(screen.getByRole("button", { name: "Browse for a folder" }));

    expect(screen.getByRole("radio", { name: "D:\\picked" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ folder: "D:\\picked" }));
  });

  it("keeps the browse result selected when browsing is cancelled", async () => {
    const user = userEvent.setup();
    renderDialog({ onBrowse: vi.fn(async () => null) });

    await user.click(screen.getByRole("button", { name: "Browse for a folder" }));

    expect(screen.getByRole("radio", { name: "C:\\repo" })).toBeChecked();
  });

  it("asks only for the group box when the folder is already known", async () => {
    const user = userEvent.setup();
    const props = renderDialog({ ask: { folder: false, group: true } });
    expect(screen.queryByRole("radio", { name: "C:\\recent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Browse for a folder" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith({ folder: null, group: null });
  });

  it("asks only for the folder when the group is not chosen here (split)", async () => {
    const user = userEvent.setup();
    const props = renderDialog({ ask: { folder: true, group: false } });

    // Folder-only prompts (split, group row add button) are titled for the folder and show no group choice.
    expect(screen.getByRole("dialog", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Group" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "API" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith({ folder: "C:\\repo", group: null });
  });
});

describe("TerminalOpenDialog reference layout", () => {
  it("is titled New terminal, names the group, has a close button and Focus after opening on", () => {
    renderDialog();
    expect(screen.getByRole("dialog", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.getByText("in group Terminal 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Focus after opening" })).toBeChecked();
  });

  it("shows Start in as a read-only field with the chosen folder", () => {
    renderDialog();
    const field = screen.getByRole("textbox", { name: "Start in" });
    expect(field).toHaveValue("C:\\repo");
    expect(field).toHaveAttribute("readonly");
  });

  it("fills the run command from a quick chip", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "claude" }));
    expect(screen.getByRole("textbox", { name: "Run command" })).toHaveValue("claude");
  });

  it("sends the run command and turns focus off when the box is cleared", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.type(screen.getByRole("textbox", { name: "Run command" }), "npm test");
    await user.click(screen.getByRole("checkbox", { name: "Focus after opening" }));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ command: "npm test", focus: false }));
  });

  it("the Open in a new group checkbox asks for a new group named automatically", async () => {
    const user = userEvent.setup();
    const props = renderDialog();
    await user.click(screen.getByRole("checkbox", { name: "Open in a new group" }));
    expect(screen.queryByRole("radio", { name: "New group" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ group: { kind: "new", name: "" } }));
  });

  it("shows the reference footer hint", () => {
    renderDialog();
    expect(screen.getByText("Enter to open · Esc to cancel")).toBeInTheDocument();
  });
});

describe("TerminalOpenDialog optional name (#45)", () => {
  const automaticNameFor = (groupId: string | null) => (groupId ? `Auto ${groupId}` : "PowerShell");

  function renderNamed(ask = { folder: true, group: true }) {
    const props = {
      ask,
      folders: ["C:\\repo"],
      initialFolder: "C:\\repo",
      groups,
      activeGroupId: "g-default",
      fixedGroupId: null,
      automaticNameFor,
      onBrowse: vi.fn(async () => null),
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    };
    render(<TerminalOpenDialog {...props} />);
    return props;
  }

  it("shows the name field in every prompt shape, with the automatic name as placeholder", () => {
    for (const ask of [{ folder: true, group: true }, { folder: true, group: false }, { folder: false, group: true }]) {
      cleanup();
      renderNamed(ask);
      const field = screen.getByRole("textbox", { name: "Terminal name" });
      expect(field).toHaveAttribute("placeholder", "Auto g-default");
    }
  });

  it("sends the typed name, trimmed, with the folder and group", async () => {
    const user = userEvent.setup();
    const props = renderNamed();
    await user.type(screen.getByRole("textbox", { name: "Terminal name" }), "  API  ");
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ name: "API" }));
  });

  it("sends no name when the field is blank or only spaces", async () => {
    const user = userEvent.setup();
    const props = renderNamed();
    await user.type(screen.getByRole("textbox", { name: "Terminal name" }), "   ");
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm.mock.calls[0][0].name).toBeUndefined();
  });

  it("caps a long name at 40 characters", async () => {
    const user = userEvent.setup();
    const props = renderNamed();
    await user.type(screen.getByRole("textbox", { name: "Terminal name" }), "n".repeat(60));
    await user.click(screen.getByRole("button", { name: "Open terminal" }));
    expect(props.onConfirm.mock.calls[0][0].name).toHaveLength(40);
  });

  it("Enter in the name field confirms the prompt", async () => {
    const user = userEvent.setup();
    const props = renderNamed();
    await user.type(screen.getByRole("textbox", { name: "Terminal name" }), "logs{Enter}");
    expect(props.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ name: "logs" }));
  });

  it("the placeholder follows Open in a new group", async () => {
    const user = userEvent.setup();
    renderNamed();
    expect(screen.getByRole("textbox", { name: "Terminal name" })).toHaveAttribute("placeholder", "Auto g-default");
    await user.click(screen.getByRole("checkbox", { name: "Open in a new group" }));
    expect(screen.getByRole("textbox", { name: "Terminal name" })).toHaveAttribute("placeholder", "PowerShell");
  });

  it("cancel confirms nothing", async () => {
    const user = userEvent.setup();
    const props = renderNamed();
    await user.type(screen.getByRole("textbox", { name: "Terminal name" }), "logs");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onConfirm).not.toHaveBeenCalled();
    expect(props.onCancel).toHaveBeenCalled();
  });
});
