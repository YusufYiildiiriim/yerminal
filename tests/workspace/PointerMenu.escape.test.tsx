import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PointerMenu, type PointerMenuTarget } from "../../src/features/workspace/PointerMenu";

afterEach(cleanup);

const target: PointerMenuTarget = { x: 10, y: 10, label: "Test menu", items: [{ label: "One", onSelect: vi.fn() }] };

// Issue #108: the opener must get focus back while the menu still holds it. The caller's focus restore cannot depend on
// listeners that the menu's own unmount removes, so Escape hands control to onEscape first, while the menu is mounted.
describe("PointerMenu Escape", () => {
  it("calls onEscape while the menu is still mounted, and before onClose", () => {
    const order: string[] = [];
    const onEscape = vi.fn(() => order.push(screen.queryByRole("menu") ? "escape: menu mounted" : "escape: menu gone"));
    const onClose = vi.fn(() => order.push("close"));
    render(<PointerMenu target={target} onClose={onClose} onEscape={onEscape} />);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(order).toEqual(["escape: menu mounted", "close"]);
  });

  it("still closes on Escape when no onEscape is given", () => {
    const onClose = vi.fn();
    render(<PointerMenu target={target} onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
