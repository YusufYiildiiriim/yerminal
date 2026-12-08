import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RightActivityRail } from "../../src/shell/RightActivityRail";

afterEach(cleanup);

describe("RightActivityRail", () => {
  it("is a navigation landmark with exactly the Apps and auto-hide buttons, no UI or Code buttons", () => {
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} />);
    const rail = screen.getByRole("navigation", { name: "Right activity rail" });
    expect(within(rail).getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^(UI|Code)$/ })).toBeNull();
  });

  it("draws the Apps and auto-hide buttons as icons, like the left rail", () => {
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} />);
    for (const name of ["Apps", "Automatically hide app panel"]) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector("svg")).not.toBeNull();
      expect(button.textContent).toBe("");
    }
  });

  it("shows the Apps button pressed while the panel is open and reports clicks", () => {
    const onToggleApps = vi.fn();
    const { rerender } = render(<RightActivityRail appsOpen={false} onToggleApps={onToggleApps} autoHide={false} onToggleAutoHide={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Apps" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Apps" }));
    expect(onToggleApps).toHaveBeenCalledTimes(1);
    rerender(<RightActivityRail appsOpen={true} onToggleApps={onToggleApps} autoHide={false} onToggleAutoHide={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Apps" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lists open apps as named squares without icons and reports the clicked app", () => {
    const onSelectApp = vi.fn();
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube" }, { id: "x", name: "X" }]} activeApp="x" onSelectApp={onSelectApp} />);
    const list = screen.getByRole("list", { name: "Open apps" });
    expect(list.querySelector("svg")).toBeNull();
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["YouTube", "X"]);
    expect(items[1].getAttribute("aria-current")).toBe("true");
    fireEvent.click(items[0]);
    expect(onSelectApp).toHaveBeenCalledWith("yt");
  });

  it("reports the auto-hide state and toggles it", () => {
    const onToggleAutoHide = vi.fn();
    const { rerender } = render(<RightActivityRail appsOpen={true} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={onToggleAutoHide} />);
    const toggle = screen.getByRole("button", { name: "Automatically hide app panel" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(onToggleAutoHide).toHaveBeenCalledTimes(1);
    rerender(<RightActivityRail appsOpen={true} onToggleApps={vi.fn()} autoHide={true} onToggleAutoHide={onToggleAutoHide} />);
    expect(screen.getByRole("button", { name: "Keep app panel visible" }).getAttribute("aria-pressed")).toBe("true");
  });
});
