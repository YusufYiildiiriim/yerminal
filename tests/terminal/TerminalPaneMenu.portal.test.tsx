import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TerminalPaneMenu } from "../../src/features/terminal/TerminalPaneMenu";

afterEach(cleanup);

function renderInClippedPane() {
  return render(<div className="terminal-pane-frame"><div className="pane-box" style={{ overflow: "hidden" }}>
    <header className="terminal-pane-header">
      <TerminalPaneMenu terminalName="Terminal 2" moveTargets={[]} onRename={vi.fn()} onMove={vi.fn()} onSplit={vi.fn()} onClose={vi.fn()} />
    </header>
  </div></div>);
}

describe("TerminalPaneMenu portal", () => {
  it("is rendered outside the pane so the pane's overflow cannot clip it", async () => {
    const user = userEvent.setup();
    const view = renderInClippedPane();
    await user.click(screen.getByRole("button", { name: "More actions for Terminal 2" }));
    const menu = screen.getByRole("menu", { name: "Terminal 2 actions" });
    expect(view.container.querySelector(".terminal-pane-frame")!.contains(menu)).toBe(false);
    expect(menu.style.position).toBe("fixed");
  });

  it("closes when the page scrolls and keeps focus on the trigger after Escape", async () => {
    const user = userEvent.setup();
    renderInClippedPane();
    const trigger = screen.getByRole("button", { name: "More actions for Terminal 2" });
    await user.click(trigger);
    fireEvent.scroll(window);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("choosing an item closes the menu and still reaches the action", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<TerminalPaneMenu terminalName="Terminal 2" moveTargets={[]} onRename={onRename} onMove={vi.fn()} onSplit={vi.fn()} onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "More actions for Terminal 2" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
