import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppPlacementMenu } from "../../src/features/app-panel/AppPlacementMenu";
import { AppStageSlot } from "../../src/features/app-panel/AppStageSlot";
import { AppDropGuide } from "../../src/features/app-panel/AppDropGuide";
import type { AppPlacement } from "../../src/features/app-panel/appPlacement";

afterEach(() => cleanup());

describe("placement menu", () => {
  it("opens a menu of the five placements, Free disabled in the tiled layout", () => {
    render(<AppPlacementMenu layout="tiled" current={{ mode: "panel" }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Place app" }));
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual(["Panel", "Split right", "Split below", "Full stage", "Free"]);
    expect(screen.getByRole("menuitemradio", { name: "Free" })).toBeDisabled();
  });

  it("marks the current placement and enables Free in the free layout", () => {
    render(<AppPlacementMenu layout="floating" current={{ mode: "full" }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Place app" }));
    expect(screen.getByRole("menuitemradio", { name: "Full stage" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: "Free" })).toBeEnabled();
  });

  it("selecting an option reports its id and returns focus to the trigger", () => {
    const onSelect = vi.fn();
    render(<AppPlacementMenu layout="tiled" current={{ mode: "panel" }} onSelect={onSelect} />);
    const trigger = screen.getByRole("button", { name: "Place app" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Split right" }));
    expect(onSelect).toHaveBeenCalledWith("split-right");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("Escape closes the menu and returns focus to the trigger", () => {
    render(<AppPlacementMenu layout="tiled" current={{ mode: "panel" }} onSelect={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Place app" });
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("moving focus out closes the menu without taking focus back", () => {
    render(
      <>
        <AppPlacementMenu layout="tiled" current={{ mode: "panel" }} onSelect={vi.fn()} />
        <button type="button">Elsewhere</button>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Place app" }));
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    fireEvent.focusOut(screen.getByRole("menu"), { relatedTarget: elsewhere });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Place app" }));
  });
});

describe("stage slot", () => {
  const slot = (placement: AppPlacement, onChange = vi.fn(), onRelease = vi.fn()) => {
    const contentRef = createRef<HTMLDivElement>();
    const view = render(
      <AppStageSlot placement={placement} title="Music" layout="tiled" contentRef={contentRef} onChange={onChange} />,
    );
    return { ...view, contentRef, onChange, onRelease };
  };

  it("exposes the content element for the native window and names the placement", () => {
    const { contentRef, container } = slot({ mode: "split", edge: "right", ratio: 0.5 });
    expect(contentRef.current).toBe(container.querySelector(".app-stage-content"));
    expect(container.querySelector("[data-placement]")).toHaveAttribute("data-placement", "split");
  });

  it("split on the right: the divider is a vertical separator; ArrowLeft grows the app", () => {
    const onChange = vi.fn();
    slot({ mode: "split", edge: "right", ratio: 0.5 }, onChange);
    const divider = screen.getByRole("separator", { name: "Resize app split" });
    expect(divider).toHaveAttribute("aria-orientation", "vertical");
    expect(divider).toHaveAttribute("aria-valuenow", "50");
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    const next = onChange.mock.calls[0][0] as AppPlacement;
    expect(next.mode).toBe("split");
    expect(next).toMatchObject({ edge: "right" });
    expect((next as { ratio: number }).ratio).toBeCloseTo(0.55, 5);
  });

  it("split below: the divider is horizontal and ArrowUp grows the app", () => {
    const onChange = vi.fn();
    slot({ mode: "split", edge: "bottom", ratio: 0.5 }, onChange);
    const divider = screen.getByRole("separator", { name: "Resize app split" });
    expect(divider).toHaveAttribute("aria-orientation", "horizontal");
    fireEvent.keyDown(divider, { key: "ArrowUp" });
    expect((onChange.mock.calls[0][0] as { ratio: number }).ratio).toBeCloseTo(0.55, 5);
  });

  it("free card: has a resize handle at the corner and no split divider", () => {
    slot({ mode: "free", rect: { x: 10, y: 10, width: 300, height: 200 } });
    expect((document.querySelector('[data-handle="se"]') as HTMLElement)).toBeInTheDocument();
    expect(screen.queryByRole("separator", { name: "Resize app split" })).toBeNull();
  });
});

describe("drop guide", () => {
  it("shows the four zones and marks the one under the pointer", () => {
    const { container } = render(<AppDropGuide zone="bottom" />);
    const zones = Array.from(container.querySelectorAll("[data-zone]"));
    expect(zones.map((zone) => zone.getAttribute("data-zone"))).toEqual(["left", "right", "top", "bottom"]);
    expect(container.querySelector('[data-zone="bottom"]')).toHaveAttribute("data-active", "true");
    expect(container.querySelector('[data-zone="left"]')).toHaveAttribute("data-active", "false");
    expect(screen.getByText("Drop below terminals")).toBeInTheDocument();
  });

  it("marks no zone and shows no label when the pointer is in the middle", () => {
    const { container } = render(<AppDropGuide zone={null} />);
    expect(container.querySelectorAll('[data-active="true"]')).toHaveLength(0);
    expect(container.querySelector(".app-drop-label")).toBeNull();
  });
});

describe("full stage and free card controls", () => {
  const cardRect = { x: 100, y: 100, width: 300, height: 200 };

  function freeCard(placement: AppPlacement, onChange = vi.fn()) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    render(<AppStageSlot placement={placement} title="Music" layout="floating" contentRef={createRef()} stageHost={host} onChange={onChange} />);
    return { onChange };
  }

  it("full stage without a previous placement: Back to terminals returns to the panel", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "full" }} title="Music" layout="tiled" contentRef={createRef()} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to terminals" }));
    expect(onChange).toHaveBeenCalledWith({ mode: "panel" });
  });

  it("full stage: Back to terminals returns to the split the app came from", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "full", back: { mode: "split", edge: "bottom", ratio: 0.4 } }} title="Music" layout="tiled" contentRef={createRef()} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to terminals" }));
    expect(onChange).toHaveBeenCalledWith({ mode: "split", edge: "bottom", ratio: 0.4 });
  });

  it("the card has eight handles: four edges and four corners", () => {
    freeCard({ mode: "free", rect: cardRect });
    const handles = Array.from(document.querySelectorAll("[data-handle]")).map((element) => element.getAttribute("data-handle"));
    expect(handles.sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
  });

  it("arrow keys on the header move the card by eight pixels, Shift+arrows resize it", () => {
    const { onChange } = freeCard({ mode: "free", rect: cardRect });
    const header = screen.getByRole("group", { name: "Move or resize app card" });
    fireEvent.keyDown(header, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 108, y: 100, width: 300, height: 200 } });
    fireEvent.keyDown(header, { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 100, y: 92, width: 300, height: 200 } });
    fireEvent.keyDown(header, { key: "ArrowRight", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 100, y: 100, width: 308, height: 200 } });
    fireEvent.keyDown(header, { key: "ArrowUp", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 100, y: 100, width: 300, height: 192 } });
  });

  it("keyboard moves stop at the stage edge", () => {
    const { onChange } = freeCard({ mode: "free", rect: { x: 0, y: 0, width: 300, height: 200 } });
    fireEvent.keyDown(screen.getByRole("group", { name: "Move or resize app card" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith({ mode: "free", rect: { x: 0, y: 0, width: 300, height: 200 } });
  });

  it("pointer path: dragging the south-east handle resizes the card and commits on release", () => {
    const { onChange } = freeCard({ mode: "free", rect: cardRect });
    const handle = (document.querySelector('[data-handle="se"]') as HTMLElement);
    fireEvent.pointerDown(handle, { clientX: 400, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 450, clientY: 330, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 450, clientY: 330, pointerId: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ mode: "free", rect: { x: 100, y: 100, width: 350, height: 230 } });
  });

  it("pointer path: dragging the west edge moves the left side and keeps the right side", () => {
    const { onChange } = freeCard({ mode: "free", rect: cardRect });
    const handle = document.querySelector('[data-handle="w"]') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 150, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 60, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 60, clientY: 150, pointerId: 1 });
    expect(onChange).toHaveBeenCalledWith({ mode: "free", rect: { x: 60, y: 100, width: 340, height: 200 } });
  });
});

/** A stage of 1000 by 600 CSS px, so the divider ratio is measured (not the 0.5 fallback). */
function stageOf(): HTMLElement {
  const element = document.createElement("div");
  document.body.appendChild(element);
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  return element;
}

describe("gestures: Escape, cancel and capture loss", () => {
  const handleSE = () => document.querySelector('[data-handle="se"]') as HTMLElement;

  it("Escape during a divider drag restores the start ratio and commits nothing", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.5 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stageOf()} onChange={onChange} />);
    const divider = screen.getByRole("separator", { name: "Resize app split" });
    fireEvent.pointerDown(divider, { clientX: 497, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    expect(divider).toHaveAttribute("aria-valuenow", "40");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(divider).toHaveAttribute("aria-valuenow", "50");
    fireEvent.pointerUp(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a pointer cancel during a divider drag commits nothing", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.5 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stageOf()} onChange={onChange} />);
    const divider = screen.getByRole("separator", { name: "Resize app split" });
    fireEvent.pointerDown(divider, { clientX: 497, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    fireEvent.pointerCancel(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    expect(divider).toHaveAttribute("aria-valuenow", "50");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("losing the pointer capture ends a divider drag and commits the live ratio", () => {
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "split", edge: "right", ratio: 0.5 }} title="Music" layout="tiled" contentRef={createRef()} stageHost={stageOf()} onChange={onChange} />);
    const divider = screen.getByRole("separator", { name: "Resize app split" });
    fireEvent.pointerDown(divider, { clientX: 497, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    fireEvent.lostPointerCapture(divider, { pointerId: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0][0] as { ratio: number }).ratio).toBeCloseTo(397 / 994, 5);
  });

  it("Escape during a card resize restores the card and commits nothing", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const onChange = vi.fn();
    render(<AppStageSlot placement={{ mode: "free", rect: { x: 100, y: 100, width: 300, height: 200 } }} title="Music" layout="floating" contentRef={createRef()} stageHost={host} onChange={onChange} />);
    fireEvent.pointerDown(handleSE(), { clientX: 400, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handleSE(), { clientX: 450, clientY: 330, pointerId: 1 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(handleSE(), { clientX: 450, clientY: 330, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("accessibility of the free card", () => {
  it("the resize handles are hidden from assistive technology; the card is operated from its header group", () => {
    render(<AppStageSlot placement={{ mode: "free", rect: { x: 100, y: 100, width: 300, height: 200 } }} title="Music" layout="floating" contentRef={createRef()} onChange={vi.fn()} />);
    const handles = Array.from(document.querySelectorAll("[data-handle]"));
    expect(handles).toHaveLength(8);
    for (const handle of handles) {
      expect(handle).toHaveAttribute("aria-hidden", "true");
      expect(handle).not.toHaveAttribute("aria-label");
    }
    expect(screen.getByRole("group", { name: "Move or resize app card" })).toBeInTheDocument();
  });
});

describe("Back to terminals with a stored free card in the tiled layout", () => {
  it("returns to the split on the right, not to the panel, when the effective full stage remembers a free card", () => {
    const onChange = vi.fn();
    const free: AppPlacement = { mode: "free", rect: { x: 1, y: 2, width: 300, height: 200 } };
    render(<AppStageSlot placement={{ mode: "full", back: free }} title="Music" layout="tiled" contentRef={createRef()} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to terminals" }));
    expect(onChange).toHaveBeenCalledWith({ mode: "split", edge: "right", ratio: 0.5 });
  });
});

describe("placement menu popover", () => {
  it("closes on a press outside the menu", () => {
    render(<AppPlacementMenu layout="tiled" current={{ mode: "panel" }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Place app" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
