import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import type { AppPlacement } from "../../src/features/app-panel/appPlacement";
import { settle } from "./AppPanelDock.helpers";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

const invokeMock = vi.mocked(invoke);
const SLOT = { x: 600, y: 100, width: 400, height: 600 };
const PANEL = { x: 1000, y: 112, width: 380, height: 700 };

/** The stage slot content and the dock content get their own boxes; everything else is empty. */
function mockBoxes() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const own = this.getAttribute("data-box")?.split(",").map(Number);
    const box = own ? { x: own[0], y: own[1], width: own[2], height: own[3] } : this.classList.contains("app-stage-content") ? SLOT : PANEL;
    return { left: box.x, top: box.y, width: box.width, height: box.height, right: box.x + box.width, bottom: box.y + box.height, x: box.x, y: box.y, toJSON: () => ({}) } as DOMRect;
  });
}

function placeCalls() {
  return invokeMock.mock.calls.filter(([command]) => command === "app_panel_place").map(([, args]) => (args as { rect: unknown }).rect);
}

describe("app panel dock in the stage", () => {
  let stageHost: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    stageHost = document.createElement("div");
    document.body.appendChild(stageHost);
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => (command === "app_panel_state" ? { apps: ["music"], active: "music" } : undefined));
    mockBoxes();
  });

  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  function renderDock(placement: AppPlacement, layout: "tiled" | "floating" = "tiled", host: HTMLElement | null = stageHost) {
    return render(
      <AppPanelDock open onClose={vi.fn()} placement={placement} layout={layout} stageHost={host} onPlacementChange={vi.fn()} onHostedChange={vi.fn()} />,
    );
  }

  it("places the hosted window over the stage slot when the app is split beside the terminals", async () => {
    const view = renderDock({ mode: "split", edge: "right", ratio: 0.5 });
    await settle();
    expect(stageHost.querySelector(".app-stage-content")).not.toBeNull();
    expect(placeCalls().at(-1)).toEqual(SLOT);
    view.unmount();
  });

  it("keeps the window on the dock when the placement is the panel", async () => {
    renderDock({ mode: "panel" });
    await settle();
    expect(stageHost.querySelector(".app-stage-content")).toBeNull();
    expect(placeCalls().at(-1)).toEqual(PANEL);
  });

  it("falls back to the panel when there is no stage to show the app in", async () => {
    renderDock({ mode: "full" }, "tiled", null);
    await settle();
    expect(placeCalls().at(-1)).toEqual(PANEL);
  });

  it("shows a free placement as the full stage while the terminal layout is tiled", async () => {
    renderDock({ mode: "free", rect: { x: 10, y: 10, width: 300, height: 200 } }, "tiled");
    await settle();
    expect(stageHost.querySelector('[data-placement="full"]')).not.toBeNull();
    expect(stageHost.querySelector('[data-placement="free"]')).toBeNull();
  });

  it("dragging the hosted app from the rail onto the right edge of the stage splits the stage there", async () => {
    stageHost.setAttribute("data-box", "0,0,1000,600");
    const onPlacementChange = vi.fn();
    const dragRef = { current: null as { begin: (id: string, event: { clientX: number; clientY: number; button: number }) => void; consumeSuppressClick: () => boolean } | null };
    render(<AppPanelDock open onClose={vi.fn()} placement={{ mode: "panel" }} layout="tiled" stageHost={stageHost} onPlacementChange={onPlacementChange} onHostedChange={vi.fn()} dragRef={dragRef} />);
    await settle();
    act(() => { dragRef.current?.begin("music", { clientX: 300, clientY: 20, button: 0 }); });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 990, clientY: 300, pointerId: 1 });
    expect(stageHost.querySelector('[data-zone="right"]')).toHaveAttribute("data-active", "true");
    fireEvent.pointerUp(window, { clientX: 990, clientY: 300, pointerId: 1 });
    expect(onPlacementChange).toHaveBeenCalledWith({ mode: "split", edge: "right", ratio: 0.5 });
    expect(stageHost.querySelector(".app-drop-guide")).toBeNull();
  });

  it("dropping outside the stage edges changes nothing", async () => {
    stageHost.setAttribute("data-box", "0,0,1000,600");
    const onPlacementChange = vi.fn();
    const dragRef = { current: null as { begin: (id: string, event: { clientX: number; clientY: number; button: number }) => void; consumeSuppressClick: () => boolean } | null };
    render(<AppPanelDock open onClose={vi.fn()} placement={{ mode: "panel" }} layout="tiled" stageHost={stageHost} onPlacementChange={onPlacementChange} onHostedChange={vi.fn()} dragRef={dragRef} />);
    await settle();
    act(() => { dragRef.current?.begin("music", { clientX: 300, clientY: 20, button: 0 }); });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 500, clientY: 300, pointerId: 1 });
    expect(onPlacementChange).not.toHaveBeenCalled();
  });

  it("Escape cancels the drag and removes the drop zones", async () => {
    stageHost.setAttribute("data-box", "0,0,1000,600");
    const onPlacementChange = vi.fn();
    const dragRef = { current: null as { begin: (id: string, event: { clientX: number; clientY: number; button: number }) => void; consumeSuppressClick: () => boolean } | null };
    render(<AppPanelDock open onClose={vi.fn()} placement={{ mode: "panel" }} layout="tiled" stageHost={stageHost} onPlacementChange={onPlacementChange} onHostedChange={vi.fn()} dragRef={dragRef} />);
    await settle();
    act(() => { dragRef.current?.begin("music", { clientX: 300, clientY: 20, button: 0 }); });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 990, clientY: 300, pointerId: 1 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { clientX: 990, clientY: 300, pointerId: 1 });
    expect(onPlacementChange).not.toHaveBeenCalled();
    expect(stageHost.querySelector(".app-drop-guide")).toBeNull();
  });
});

describe("split divider and selection row in the stage", () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    host.setAttribute("data-box", "0,0,1000,600");
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => (command === "app_panel_state" ? { apps: ["youtube"], active: "youtube" } : undefined));
    mockBoxes();
  });

  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("dragging the split divider changes the ratio and commits it on release", async () => {
    const onPlacementChange = vi.fn();
    render(<AppPanelDock open onClose={vi.fn()} placement={{ mode: "split", edge: "right", ratio: 0.5 }} layout="tiled" stageHost={host} onPlacementChange={onPlacementChange} onHostedChange={vi.fn()} />);
    await settle();
    const divider = host.querySelector(".app-stage-divider") as HTMLElement;
    fireEvent.pointerDown(divider, { clientX: 497, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    expect(divider).toHaveAttribute("aria-valuenow", "40");
    expect(onPlacementChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(divider, { clientX: 600, clientY: 300, pointerId: 1 });
    expect(onPlacementChange).toHaveBeenCalledTimes(1);
    const committed = onPlacementChange.mock.calls[0][0] as { mode: string; edge: string; ratio: number };
    expect(committed).toMatchObject({ mode: "split", edge: "right" });
    expect(committed.ratio).toBeCloseTo(397 / 994, 5);
  });

  it("dragging the hosted app's selection row onto the stage edge splits the stage there", async () => {
    const onPlacementChange = vi.fn();
    render(<AppPanelDock open browse onClose={vi.fn()} placement={{ mode: "panel" }} layout="tiled" stageHost={host} onPlacementChange={onPlacementChange} onHostedChange={vi.fn()} />);
    await settle();
    const row = screen.getByRole("button", { name: "Open YouTube" });
    fireEvent.pointerDown(row, { clientX: 300, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 990, clientY: 300, pointerId: 1 });
    expect(host.querySelector('[data-zone="right"]')).toHaveAttribute("data-active", "true");
    fireEvent.pointerUp(window, { clientX: 990, clientY: 300, pointerId: 1 });
    expect(onPlacementChange).toHaveBeenCalledWith({ mode: "split", edge: "right", ratio: 0.5 });
    expect(screen.getByRole("group", { name: "Apps" })).toBeTruthy();
  });
});
