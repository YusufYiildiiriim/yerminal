import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppStageSlot } from "../../src/features/app-panel/AppStageSlot";
import type { AppPlacement } from "../../src/features/app-panel/appPlacement";

afterEach(() => cleanup());

/** A stage of 1000 by 600 CSS px, measured by the slot (the ratio and the card are fitted to it). */
function stage1000(): HTMLElement {
  const element = document.createElement("div");
  document.body.appendChild(element);
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  return element;
}

describe("a free card that hangs past the stage starts from the box it is shown at", () => {
  // Stored at x 950 on a 1000 px stage with a 300 px card: the card is shown at x 700.
  const hanging: AppPlacement = { mode: "free", rect: { x: 950, y: 100, width: 300, height: 200 } };

  it("an arrow key moves the card from the shown box", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={hanging} title="Music" layout="floating" contentRef={createRef()} stageHost={stage1000()} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("group", { name: "Move or resize app card" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 692, y: 100, width: 300, height: 200 } });
  });

  it("a header drag moves the card from the shown box", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={hanging} title="Music" layout="floating" contentRef={createRef()} stageHost={stage1000()} onChange={onChange} />);
    const header = screen.getByRole("group", { name: "Move or resize app card" });
    fireEvent.pointerDown(header, { clientX: 500, clientY: 150, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 492, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(header, { clientX: 492, clientY: 150, pointerId: 1 });
    expect(onChange).toHaveBeenCalledWith({ mode: "free", rect: { x: 692, y: 100, width: 300, height: 200 } });
  });

  it("a south-east resize starts from the shown box", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={hanging} title="Music" layout="floating" contentRef={createRef()} stageHost={stage1000()} onChange={onChange} />);
    const handle = document.querySelector('[data-handle="se"]') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 400, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 390, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 390, clientY: 300, pointerId: 1 });
    expect(onChange).toHaveBeenCalledWith({ mode: "free", rect: { x: 700, y: 100, width: 290, height: 200 } });
  });
});

describe("the split ratio is the share the app really takes", () => {
  // On a 1000 px stage the app keeps at least 240 px and the terminal area at least 240 px (room 994):
  // the largest share is 754 / 994, about 76 percent, not the stored 80.
  it("aria-valuenow shows the visible share, not the stored ratio", () => {
    render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.8 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stage1000()} onChange={vi.fn()} />);
    expect(screen.getByRole("separator", { name: "Resize app split" })).toHaveAttribute("aria-valuenow", "76");
  });

  it("a key step shrinks the app from the visible share, so the divider moves", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.8 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stage1000()} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize app split" }), { key: "ArrowRight" });
    expect((onChange.mock.calls[0][0] as { ratio: number }).ratio).toBeCloseTo(754 / 994 - 0.05, 5);
  });
});
