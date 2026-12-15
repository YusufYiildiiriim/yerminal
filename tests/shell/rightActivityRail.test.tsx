import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RightActivityRail } from "../../src/shell/RightActivityRail";

afterEach(cleanup);

describe("RightActivityRail", () => {
  it("is a navigation landmark with the Apps button and no auto-hide toggle", () => {
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} />);
    const rail = screen.getByRole("navigation", { name: "Right activity rail" });
    expect(within(rail).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /automatically hide|keep app panel/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(UI|Code)$/ })).toBeNull();
  });

  it("draws the Apps button as an icon, like the left rail", () => {
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Apps" });
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("");
  });

  it("shows the Apps button pressed while the selection is open and reports clicks", () => {
    const onToggleApps = vi.fn();
    const { rerender } = render(<RightActivityRail appsOpen={false} onToggleApps={onToggleApps} />);
    expect(screen.getByRole("button", { name: "Apps" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Apps" }));
    expect(onToggleApps).toHaveBeenCalledTimes(1);
    rerender(<RightActivityRail appsOpen={true} onToggleApps={onToggleApps} />);
    expect(screen.getByRole("button", { name: "Apps" }).getAttribute("aria-pressed")).toBe("true");
  });
});
