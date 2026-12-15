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

  it("lists open apps between Apps and Design, reports clicks and context menu, and marks the active app", () => {
    const onSelectApp = vi.fn();
    const onAppContextMenu = vi.fn();
    render(
      <RightActivityRail
        appsOpen={false}
        onToggleApps={vi.fn()}
        apps={[
          { id: "youtube-music", name: "YouTube Music" },
          { id: "x", name: "X" },
        ]}
        activeAppId="youtube-music"
        appIcons={{ "youtube-music": "music" }}
        onSelectApp={onSelectApp}
        onAppContextMenu={onAppContextMenu}
        designOpen={false}
        onToggleDesign={vi.fn()}
      />,
    );
    const rail = screen.getByRole("navigation", { name: "Right activity rail" });
    const buttons = within(rail).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Apps", "YouTube Music", "X", "Design"]);
    expect(buttons[3].classList.contains("right-rail-design")).toBe(true);

    const ym = screen.getByRole("button", { name: "YouTube Music" });
    expect(ym.getAttribute("aria-pressed")).toBe("true");
    expect(ym.getAttribute("title")).toBe("YouTube Music");
    expect(ym.querySelector("svg")).not.toBeNull();

    const xBtn = screen.getByRole("button", { name: "X" });
    expect(xBtn.getAttribute("aria-pressed")).toBe("false");
    expect(xBtn.textContent).toBe("X");

    fireEvent.click(xBtn);
    expect(onSelectApp).toHaveBeenCalledWith("x");

    const prevented = !fireEvent.contextMenu(ym, { clientX: 900, clientY: 120 });
    expect(prevented).toBe(true);
    expect(onAppContextMenu).toHaveBeenCalledWith("youtube-music", { top: 120, left: 900 });
  });
});
