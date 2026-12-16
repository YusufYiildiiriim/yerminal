import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import type { AppPlacement } from "../../src/features/app-panel/appPlacement";
import { settle } from "./AppPanelDock.helpers";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

const invokeMock = vi.mocked(invoke);
const SLOT_SIZE = { x: 600, y: 100, width: 400, height: 600 };
const PANEL = { x: 1000, y: 112, width: 380, height: 700 };

/** The stage slot content takes `slot` (changeable per test), the dock content and the stage host take fixed boxes. */
let slot = SLOT_SIZE;

function rectOf(box: { x: number; y: number; width: number; height: number }) {
  return { left: box.x, top: box.y, width: box.width, height: box.height, right: box.x + box.width, bottom: box.y + box.height, x: box.x, y: box.y, toJSON: () => ({}) } as DOMRect;
}

function placeCalls(): unknown[] {
  return invokeMock.mock.calls.filter(([command]) => command === "app_panel_place").map(([, args]) => (args as { rect: unknown }).rect);
}

function visibilityCalls(): boolean[] {
  return invokeMock.mock.calls.filter(([command]) => command === "app_panel_set_visible").map(([, args]) => (args as { visible: boolean }).visible);
}

let host: HTMLDivElement;
let observerCallback: ResizeObserverCallback | null = null;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  slot = SLOT_SIZE;
  host = document.createElement("div");
  document.body.appendChild(host);
  host.setAttribute("data-box", "0,0,1000,600");
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string) => (command === "app_panel_state" ? { apps: ["music"], active: "music" } : undefined));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const own = this.getAttribute("data-box")?.split(",").map(Number);
    if (own) return rectOf({ x: own[0], y: own[1], width: own[2], height: own[3] });
    return rectOf(this.classList.contains("app-stage-content") ? slot : PANEL);
  });
  observerCallback = null;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { observerCallback = callback; }
    observe() { /* the test fires the callback itself */ }
    disconnect() { /* nothing to release */ }
    unobserve() { /* nothing to release */ }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A dock whose placement is kept by the test, the way App keeps it. */
function Harness({ initial, open = true, onOpen, onChange }: { initial: AppPlacement; open?: boolean; onOpen?: () => void; onChange?: (placement: AppPlacement) => void }) {
  const [placement, setPlacement] = useState(initial);
  return (
    <AppPanelDock
      open={open}
      onClose={vi.fn()}
      onOpen={onOpen}
      placement={placement}
      layout="floating"
      stageHost={host}
      onPlacementChange={(next) => { setPlacement(next); onChange?.(next); }}
      onHostedChange={vi.fn()}
    />
  );
}

describe("stage hidden: the native window is hidden and shown again", () => {
  it("hides the window when the stage has no size, and shows and places it again when the stage comes back", async () => {
    render(<Harness initial={{ mode: "split", edge: "right", ratio: 0.5 }} />);
    await settle();
    expect(placeCalls().at(-1)).toEqual(SLOT_SIZE);
    slot = { x: 0, y: 0, width: 0, height: 0 };
    await act(async () => { observerCallback?.([], {} as ResizeObserver); });
    await settle();
    expect(visibilityCalls().at(-1)).toBe(false);
    slot = SLOT_SIZE;
    invokeMock.mockClear();
    await act(async () => { observerCallback?.([], {} as ResizeObserver); });
    await settle();
    expect(visibilityCalls().at(-1)).toBe(true);
    expect(placeCalls().at(-1)).toEqual(SLOT_SIZE);
  });
});

describe("the window follows the placement while it changes", () => {
  it("re-places the window after a keyboard move of the free card", async () => {
    render(<Harness initial={{ mode: "free", rect: { x: 100, y: 100, width: 300, height: 200 } }} />);
    await settle();
    const before = placeCalls().length;
    fireEvent.keyDown(screen.getByRole("group", { name: "Move or resize app card" }), { key: "ArrowRight" });
    await settle();
    expect(placeCalls().length).toBeGreaterThan(before);
  });

  it("re-places the window while the free card is dragged, not only when it is released", async () => {
    render(<Harness initial={{ mode: "free", rect: { x: 100, y: 100, width: 300, height: 200 } }} />);
    await settle();
    const before = placeCalls().length;
    const handle = document.querySelector('[data-handle="se"]') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 400, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 450, clientY: 330, pointerId: 1 });
    await settle();
    expect(placeCalls().length).toBeGreaterThan(before);
    fireEvent.pointerUp(handle, { clientX: 450, clientY: 330, pointerId: 1 });
  });

  it("re-places the window when a divider drag is committed", async () => {
    render(<Harness initial={{ mode: "split", edge: "right", ratio: 0.5 }} />);
    await settle();
    const before = placeCalls().length;
    const divider = host.querySelector(".app-stage-divider") as HTMLElement;
    fireEvent.pointerDown(divider, { clientX: 497, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    await settle();
    expect(placeCalls().length).toBeGreaterThan(before);
  });

  it("re-places the window when the edge changes from the placement menu", async () => {
    render(<Harness initial={{ mode: "split", edge: "right", ratio: 0.5 }} />);
    await settle();
    const before = placeCalls().length;
    fireEvent.click(within(host).getByRole("button", { name: "Place app" }));
    fireEvent.click(within(host).getByRole("menuitemradio", { name: "Split below" }));
    await settle();
    expect(placeCalls().length).toBeGreaterThan(before);
  });
});

describe("panel placement opens the dock and keeps focus on the hosted app", () => {
  it("opens the dock when Back to terminals returns to the panel while the dock is closed", async () => {
    const onOpen = vi.fn();
    render(<Harness initial={{ mode: "full" }} open={false} onOpen={onOpen} />);
    await settle();
    fireEvent.click(within(host).getByRole("button", { name: "Back to terminals" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("opens the dock when Panel is chosen from the stage menu while the dock is closed", async () => {
    const onOpen = vi.fn();
    render(<Harness initial={{ mode: "split", edge: "right", ratio: 0.5 }} open={false} onOpen={onOpen} />);
    await settle();
    fireEvent.click(within(host).getByRole("button", { name: "Place app" }));
    fireEvent.click(within(host).getByRole("menuitemradio", { name: "Panel" }));
    await settle();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("returns the hosted app to headerless panel content when Panel is chosen from the stage menu", async () => {
    render(<Harness initial={{ mode: "split", edge: "right", ratio: 0.5 }} />);
    await settle();
    fireEvent.click(within(host).getByRole("button", { name: "Place app" }));
    fireEvent.click(within(host).getByRole("menuitemradio", { name: "Panel" }));
    await settle();
    expect(host.querySelector(".app-stage-slot")).toBeNull();
    expect(document.querySelector(".app-panel-content")?.getAttribute("data-headerless")).toBe("true");
  });
});
