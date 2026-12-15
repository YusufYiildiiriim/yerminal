import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDesignStagePan, type DesignStagePan } from "../../src/features/design/useDesignStagePan";

function PanHarness({
  resetKey,
  onState,
}: {
  resetKey?: string | null;
  onState: (pan: DesignStagePan) => void;
}) {
  const pan = useDesignStagePan(resetKey);
  onState(pan);
  return (
    <div
      data-testid="stage"
      data-dragging={String(pan.dragging)}
      data-moved={String(pan.moved)}
      data-offset={`${pan.offset.x},${pan.offset.y}`}
      onPointerDown={pan.onPointerDown}
    />
  );
}

function dispatchWindowPointer(type: "pointermove" | "pointerup" | "pointercancel", coords?: { clientX: number; clientY: number }) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: coords?.clientX ?? 0,
    clientY: coords?.clientY ?? 0,
  });
  window.dispatchEvent(event);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useDesignStagePan", () => {
  it("starts at {0, 0} with dragging=false and moved=false", () => {
    let latest!: DesignStagePan;
    render(<PanHarness onState={(pan) => { latest = pan; }} />);

    expect(latest.offset).toEqual({ x: 0, y: 0 });
    expect(latest.dragging).toBe(false);
    expect(latest.moved).toBe(false);
  });

  it("drags the stage on pointerdown -> pointermove -> pointerup and stops listening afterwards", () => {
    let latest!: DesignStagePan;
    render(<PanHarness onState={(pan) => { latest = pan; }} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 0, clientX: 100, clientY: 50 });
    expect(latest.dragging).toBe(true);

    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 145, clientY: 30 });
    });
    expect(latest.offset).toEqual({ x: 45, y: -20 });
    expect(latest.moved).toBe(true);
    expect(latest.dragging).toBe(true);

    act(() => {
      dispatchWindowPointer("pointerup");
    });
    expect(latest.dragging).toBe(false);
    expect(latest.offset).toEqual({ x: 45, y: -20 });

    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 300, clientY: 300 });
    });
    expect(latest.offset).toEqual({ x: 45, y: -20 });
  });

  it("accumulates offset across multiple drags", () => {
    let latest!: DesignStagePan;
    render(<PanHarness onState={(pan) => { latest = pan; }} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 0, clientX: 10, clientY: 20 });
    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 40, clientY: 55 });
      dispatchWindowPointer("pointerup");
    });
    expect(latest.offset).toEqual({ x: 30, y: 35 });

    fireEvent.pointerDown(stage, { button: 0, clientX: 200, clientY: 100 });
    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 180, clientY: 125 });
      dispatchWindowPointer("pointerup");
    });
    expect(latest.offset).toEqual({ x: 10, y: 60 });
  });

  it("ignores non-primary (right-click) pointerdown events", () => {
    let latest!: DesignStagePan;
    render(<PanHarness onState={(pan) => { latest = pan; }} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 2, clientX: 50, clientY: 50 });
    expect(latest.dragging).toBe(false);

    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 150, clientY: 150 });
    });
    expect(latest.offset).toEqual({ x: 0, y: 0 });
    expect(latest.moved).toBe(false);
  });

  it("resets offset back to {0, 0} when reset() is called", () => {
    let latest!: DesignStagePan;
    render(<PanHarness onState={(pan) => { latest = pan; }} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 0, clientX: 0, clientY: 0 });
    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 64, clientY: -18 });
      dispatchWindowPointer("pointerup");
    });
    expect(latest.moved).toBe(true);

    act(() => {
      latest.reset();
    });
    expect(latest.offset).toEqual({ x: 0, y: 0 });
    expect(latest.moved).toBe(false);
    expect(latest.dragging).toBe(false);
  });

  it("automatically resets offset when resetKey changes", () => {
    let latest!: DesignStagePan;
    const { rerender } = render(<PanHarness resetKey="app-a" onState={(pan) => { latest = pan; }} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 0, clientX: 10, clientY: 10 });
    act(() => {
      dispatchWindowPointer("pointermove", { clientX: 90, clientY: 50 });
      dispatchWindowPointer("pointerup");
    });
    expect(latest.offset).toEqual({ x: 80, y: 40 });

    rerender(<PanHarness resetKey="app-b" onState={(pan) => { latest = pan; }} />);
    expect(latest.offset).toEqual({ x: 0, y: 0 });
    expect(latest.moved).toBe(false);
  });

  it("removes active window listeners on unmount", () => {
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<PanHarness onState={() => undefined} />);
    const stage = screen.getByTestId("stage");

    fireEvent.pointerDown(stage, { button: 0, clientX: 0, clientY: 0 });
    unmount();

    const removedEvents = removeSpy.mock.calls.map(([type]) => type);
    expect(removedEvents).toContain("pointermove");
    expect(removedEvents).toContain("pointerup");
    expect(removedEvents).toContain("pointercancel");
  });
});
