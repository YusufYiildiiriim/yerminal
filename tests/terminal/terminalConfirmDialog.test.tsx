import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { TerminalConfirmDialog } from "../../src/features/terminal/TerminalConfirmDialog";
import { askTerminalConfirm } from "../../src/features/terminal/terminalConfirm";

afterEach(cleanup);

function ask(confirmLabel = "Stop terminal") {
  let result: Promise<boolean> | null = null;
  act(() => {
    result = askTerminalConfirm({ title: "Stop claude?", message: "A process is running in this terminal.", confirmLabel });
  });
  return result as unknown as Promise<boolean>;
}

describe("terminal confirm dialog", () => {
  it("renders nothing while no confirmation is pending", () => {
    render(<TerminalConfirmDialog />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the title, message and both choices, with Keep focused first", async () => {
    render(<TerminalConfirmDialog />);
    void ask();
    const dialog = await screen.findByRole("alertdialog", { name: "Stop claude?" });
    expect(dialog).toHaveTextContent("A process is running in this terminal.");
    expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Stop terminal" })).toBeInTheDocument();
  });

  it("resolves true when the confirm choice is picked and closes", async () => {
    const user = userEvent.setup();
    render(<TerminalConfirmDialog />);
    const answer = ask();
    await user.click(screen.getByRole("button", { name: "Stop terminal" }));
    await expect(answer).resolves.toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("resolves false on Keep and on Escape, and keeps nothing pending", async () => {
    const user = userEvent.setup();
    render(<TerminalConfirmDialog />);
    const kept = ask();
    await user.click(screen.getByRole("button", { name: "Keep" }));
    await expect(kept).resolves.toBe(false);

    const escaped = ask();
    await user.keyboard("{Escape}");
    await expect(escaped).resolves.toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("terminal confirm dialog focus and queue", () => {
  it("keeps Tab inside the dialog and returns focus to the element focused before it opened", async () => {
    const user = userEvent.setup();
    render(<>
      <button type="button">Outside</button>
      <TerminalConfirmDialog />
    </>);
    const outside = screen.getByRole("button", { name: "Outside" });
    outside.focus();
    const answer = ask();
    const dialog = await screen.findByRole("alertdialog");
    const keep = within(dialog).getByRole("button", { name: "Keep" });
    const stop = within(dialog).getByRole("button", { name: "Stop terminal" });
    expect(keep).toHaveFocus();

    await user.tab();
    expect(stop).toHaveFocus();
    await user.tab();
    expect(keep).toHaveFocus();
    await user.tab({ shift: true });
    expect(stop).toHaveFocus();

    await user.click(keep);
    await expect(answer).resolves.toBe(false);
    expect(outside).toHaveFocus();
  });

  it("a newer request declines the older one and both resolve", async () => {
    const user = userEvent.setup();
    render(<TerminalConfirmDialog />);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = askTerminalConfirm({ title: "First", message: "one", confirmLabel: "Stop one" });
      second = askTerminalConfirm({ title: "Second", message: "two", confirmLabel: "Stop two" });
    });
    await expect(first).resolves.toBe(false);
    const dialog = await screen.findByRole("alertdialog", { name: "Second" });
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Stop two" }));
    await expect(second).resolves.toBe(true);
  });
});
