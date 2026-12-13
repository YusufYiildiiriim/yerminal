import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppStageSlot } from "../../src/features/app-panel/AppStageSlot";

afterEach(() => cleanup());

// A 1000 px stage: the largest visible app share is 754 / 994 (about 0.7586), so a stored 0.8 is shown fitted.
function stage1000(): HTMLElement {
  const element = document.createElement("div");
  document.body.appendChild(element);
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  return element;
}
const FITTED = 754 / 994;

function mount(onChange: () => void) {
  render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.8 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stage1000()} onChange={onChange} />);
  return screen.getByRole("separator", { name: "Resize app split" });
}

describe("the stored split ratio survives a narrow stage (issue #111)", () => {
  it("a no-op key step at the fitted bound does not overwrite the stored ratio", () => {
    const onChange = vi.fn();
    fireEvent.keyDown(mount(onChange), { key: "ArrowLeft" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a drag that stays at the fitted bound does not overwrite the stored ratio", () => {
    const onChange = vi.fn();
    const divider = mount(onChange);
    fireEvent.pointerDown(divider, { clientX: 250, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 100, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 100, clientY: 300, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a step that moves the visible split commits the new visible share", () => {
    const onChange = vi.fn();
    fireEvent.keyDown(mount(onChange), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0][0] as { ratio: number }).ratio).toBeCloseTo(FITTED - 0.05, 5);
  });

  it("a drag that moves the visible split commits the new visible share", () => {
    const onChange = vi.fn();
    const divider = mount(onChange);
    fireEvent.pointerDown(divider, { clientX: 250, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 500, clientY: 300, pointerId: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0][0] as { ratio: number }).ratio).toBeCloseTo(0.5, 1);
  });

  it("aria-valuenow keeps showing the visible share", () => {
    expect(mount(vi.fn())).toHaveAttribute("aria-valuenow", "76");
  });
});
