import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionMenu } from "../../src/features/workspace/ActionMenu";
import { fitAnchoredMenu } from "../../src/features/workspace/anchoredMenu";

afterEach(cleanup);

describe("fitAnchoredMenu", () => {
  const viewport = { width: 400, height: 300 };
  const menu = { width: 120, height: 100 };

  it("opens below the trigger, right edges aligned", () => {
    const anchor = { left: 200, top: 20, right: 230, bottom: 44 } as DOMRect;
    expect(fitAnchoredMenu(anchor, menu, viewport)).toEqual({ left: 110, top: 48 });
  });

  it("opens above the trigger when there is no room below", () => {
    const anchor = { left: 200, top: 240, right: 230, bottom: 264 } as DOMRect;
    expect(fitAnchoredMenu(anchor, menu, viewport)).toEqual({ left: 110, top: 136 });
  });

  it("keeps the menu inside the viewport horizontally", () => {
    const anchor = { left: 0, top: 20, right: 10, bottom: 44 } as DOMRect;
    expect(fitAnchoredMenu(anchor, menu, viewport).left).toBe(8);
    const right = { left: 390, top: 20, right: 398, bottom: 44 } as DOMRect;
    expect(fitAnchoredMenu(right, menu, viewport).left).toBe(400 - 120 - 8);
  });

  it("clamps to the top edge when the menu is taller than the space above and below", () => {
    const anchor = { left: 200, top: 150, right: 230, bottom: 174 } as DOMRect;
    const tall = { width: 120, height: 280 };
    expect(fitAnchoredMenu(anchor, tall, viewport).top).toBe(8);
  });
});

describe("ActionMenu portal", () => {
  let widthSpy: PropertyDescriptor | undefined;
  beforeEach(() => {
    widthSpy = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get() { return this.classList.contains("shell-menu") ? 90 : 0; },
    });
  });
  afterEach(() => {
    if (widthSpy) Object.defineProperty(HTMLElement.prototype, "offsetHeight", widthSpy);
  });

  function renderInsideClippedPanel() {
    return render(<div className="workspace-tool-layout" style={{ overflow: "hidden" }}>
      <ActionMenu label="Workspace actions" title="Workspace actions" className="box" items={[{ label: "Rename workspace", onSelect: vi.fn() }]}>⋯</ActionMenu>
    </div>);
  }

  it("renders the menu outside its trigger's wrapper so no panel can clip it", async () => {
    const user = userEvent.setup();
    const view = renderInsideClippedPanel();
    const trigger = screen.getByRole("button", { name: "Workspace actions" });
    await user.click(trigger);
    const menu = screen.getByRole("menu", { name: "Workspace actions" });
    expect(view.container.querySelector(".shell-menu-wrap")!.contains(menu)).toBe(false);
    expect(menu.style.position).toBe("fixed");
  });

  it("closes when the page scrolls", async () => {
    const user = userEvent.setup();
    renderInsideClippedPanel();
    await user.click(screen.getByRole("button", { name: "Workspace actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes on outside press and returns nothing to the trigger on Escape", async () => {
    const user = userEvent.setup();
    renderInsideClippedPanel();
    const trigger = screen.getByRole("button", { name: "Workspace actions" });
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.click(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
