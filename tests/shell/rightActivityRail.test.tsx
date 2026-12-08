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

  it("lists open apps as initials squares named after the app and reports the clicked app", () => {
    const onSelectApp = vi.fn();
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube" }, { id: "x", name: "X" }]} activeApp="x" onSelectApp={onSelectApp} />);
    const list = screen.getByRole("list", { name: "Open apps" });
    expect(list.querySelector("svg")).toBeNull();
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Y", "X"]);
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual(["YouTube", "X"]);
    expect(items[1].getAttribute("aria-current")).toBe("true");
    fireEvent.click(items[0]);
    expect(onSelectApp).toHaveBeenCalledWith("yt");
  });

  it("draws the chosen icon instead of the initials", () => {
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube Music", icon: "music" }, { id: "gh", name: "GitHub Desktop", icon: "missing" }]} />);
    const [withIcon, unknownIcon] = within(screen.getByRole("list", { name: "Open apps" })).getAllByRole("listitem");
    expect(withIcon.querySelector("svg")).not.toBeNull();
    expect(withIcon.textContent).toBe("");
    expect(unknownIcon.querySelector("svg")).toBeNull();
    expect(unknownIcon.textContent).toBe("GD");
  });

  it("opens an icon picker on right-click and reports the picked mark", () => {
    const onSetAppIcon = vi.fn();
    render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube", icon: "play" }]} onSetAppIcon={onSetAppIcon} />);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "YouTube" }));
    const picker = screen.getByRole("menu", { name: "Icon for YouTube" });
    expect(within(picker).getByRole("menuitemradio", { name: "Video" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(picker).getByRole("menuitemradio", { name: "Music" }));
    expect(onSetAppIcon).toHaveBeenCalledWith("yt", "music");
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "YouTube" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Initials" }));
    expect(onSetAppIcon).toHaveBeenLastCalledWith("yt", null);
  });

  it("closes the icon picker on Escape and offers no picker without a handler", () => {
    const { rerender } = render(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube" }]} onSetAppIcon={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "YouTube" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(<RightActivityRail appsOpen={false} onToggleApps={vi.fn()} autoHide={false} onToggleAutoHide={vi.fn()} apps={[{ id: "yt", name: "YouTube" }]} />);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "YouTube" }));
    expect(screen.queryByRole("menu")).toBeNull();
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
