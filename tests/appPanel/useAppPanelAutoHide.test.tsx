import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useAppPanelAutoHide, APP_PANEL_AUTO_HIDE_KEY } from "../../src/features/app-panel/useAppPanelAutoHide";

function Harness({ setOpen: spy, initialOpen = true }: { setOpen: (open: boolean) => void; initialOpen?: boolean }) {
  const [open, setOpenState] = useState(initialOpen);
  const panel = useAppPanelAutoHide({
    open,
    setOpen: (next) => { spy(next); setOpenState(next); },
  });
  return <div>
    <div className="app-panel"><button type="button">inside panel</button></div>
    <div className="agent-usage-indicator"><button type="button">usage trigger</button></div>
    <button type="button">outside</button>
    <button type="button" onClick={panel.toggleAutoHide}>toggle auto</button>
    <button type="button" onClick={panel.toggleOpen}>toggle open</button>
    <span data-testid="state">{panel.visible ? "visible" : "hidden"} {panel.autoHide ? "auto" : "manual"}</span>
  </div>;
}

const state = () => screen.getByTestId("state").textContent;

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("useAppPanelAutoHide", () => {
  it("hides the panel when auto-hide is turned on, without changing the stored open preference", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    expect(state()).toBe("hidden auto");
    expect(spy).not.toHaveBeenCalled();
    expect(localStorage.getItem(APP_PANEL_AUTO_HIDE_KEY)).toBe("true");
  });

  it("does not write open:false on mount when auto-hide was persisted on", () => {
    localStorage.setItem(APP_PANEL_AUTO_HIDE_KEY, "true");
    const spy = vi.fn();
    render(<Harness setOpen={spy} initialOpen={true} />);
    expect(state()).toBe("hidden auto");
    expect(spy).not.toHaveBeenCalled();
  });

  it("hides on a press outside the panel while auto-hide is on and visible", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    fireEvent.click(screen.getByRole("button", { name: "toggle open" }));
    expect(state()).toBe("visible auto");
    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));
    expect(state()).toBe("hidden auto");
    expect(spy).toHaveBeenLastCalledWith(true);
  });

  it("keeps the panel visible for presses inside it", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    fireEvent.click(screen.getByRole("button", { name: "toggle open" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "inside panel" }));
    expect(state()).toBe("visible auto");
  });

  it("keeps the panel visible for a press on the title bar usage trigger", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    fireEvent.click(screen.getByRole("button", { name: "toggle open" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "usage trigger" }));
    expect(state()).toBe("visible auto");
  });

  it("does nothing on outside presses while auto-hide is off", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));
    expect(state()).toBe("visible manual");
    expect(spy).not.toHaveBeenCalled();
  });

  it("the Apps toggle shows a hidden panel and stores open:true, and hides a visible one", () => {
    const spy = vi.fn();
    render(<Harness setOpen={spy} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    fireEvent.click(screen.getByRole("button", { name: "toggle open" }));
    expect(state()).toBe("visible auto");
    expect(spy).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "toggle open" }));
    expect(spy).toHaveBeenLastCalledWith(false);
  });

  it("turning auto-hide off shows the panel again", () => {
    localStorage.setItem(APP_PANEL_AUTO_HIDE_KEY, "true");
    render(<Harness setOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "toggle auto" }));
    expect(state()).toBe("visible manual");
  });
});
