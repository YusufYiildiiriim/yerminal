import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DesignPane } from "../../src/features/design/DesignPane";
import type { useDesign } from "../../src/features/design/useDesign";

const hostMock = vi.hoisted(() => ({
  capture: vi.fn(),
  interactStart: vi.fn(),
  interactEnd: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

vi.mock("../../src/features/design/useDesignHost", () => ({
  useDesignHost: () => hostMock,
}));

function makeDesign(overrides: Partial<ReturnType<typeof useDesign>> = {}): ReturnType<typeof useDesign> {
  return {
    active: true,
    project: "C:/repo",
    rounds: [],
    highlight: null,
    message: null,
    target: null,
    focusTick: 0,
    setTarget: vi.fn(),
    setMessage: vi.fn(),
    setHighlight: vi.fn(),
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    send: vi.fn().mockResolvedValue(true),
    approve: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DesignPane header target display (#173)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: null, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: null, error: null });
    hostMock.release.mockResolvedValue(undefined);
  });

  it("renders a read-only target label with no app selector and never fetches app_panel_apps_list", () => {
    const { rerender } = render(<DesignPane design={makeDesign({ target: null })} />);
    expect(screen.queryByRole("combobox", { name: "Design target" })).toBeNull();
    expect(document.querySelector(".design-target-name")?.textContent).toBe("No target");
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("app_panel_apps_list");

    rerender(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/preview" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("localhost:5173");

    rerender(<DesignPane design={makeDesign({ target: { appId: "design-launch-1", launched: true, name: "MyApp" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("MyApp");
  });
});

describe("DesignPane draggable desktop canvas (#171)", () => {
  const sampleImage = { width: 400, height: 300, offsetX: 0, offsetY: 0, rgba: new Uint8ClampedArray(400 * 300 * 4) };

  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: sampleImage, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: sampleImage, error: null });
    hostMock.release.mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });

  it("moves snapshot and annotation surface together when dragging the pan handle and resets on Reset", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);

    const handle = await screen.findByRole("button", { name: "Drag to pan stage" });
    const canvas = document.querySelector<HTMLElement>(".design-stage-canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.querySelector("[data-app-snapshot]")).not.toBeNull();
    expect(canvas?.querySelector(".design-surface")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Reset stage position" })).toBeNull();

    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 140, clientY: 125 });
    fireEvent.pointerUp(window);

    expect(canvas?.style.transform).toBe("translate(40px, 25px)");
    const resetBtn = await screen.findByRole("button", { name: "Reset stage position" });
    fireEvent.click(resetBtn);

    await waitFor(() => expect(canvas?.style.transform).toMatch(/^translate\(0px(?:,\s*0px)?\)$/));
    expect(screen.queryByRole("button", { name: "Reset stage position" })).toBeNull();
  });
});

describe("DesignPane toolbar Interact mode (#172)", () => {
  const initialImage = { width: 400, height: 300, offsetX: 0, offsetY: 0, rgba: new Uint8ClampedArray(400 * 300 * 4) };
  const freshImage = { width: 420, height: 320, offsetX: 0, offsetY: 0, rgba: new Uint8ClampedArray(420 * 320 * 4) };

  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: initialImage, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: freshImage, error: null });
    hostMock.release.mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });

  it("controls web interact mode solely from the toolbar without a duplicate header button", () => {
    render(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/" } })} />);
    const interactButtons = screen.getAllByRole("button", { name: "Interact" });
    expect(interactButtons).toHaveLength(1);
    const frame = document.querySelector<HTMLElement>(".design-frame");
    expect(frame?.getAttribute("data-interact")).toBe("false");

    fireEvent.click(interactButtons[0]);
    expect(frame?.getAttribute("data-interact")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(frame?.getAttribute("data-interact")).toBe("false");
  });

  it("starts native interact on desktop target and refreshes snapshot when leaving Interact", async () => {
    render(<DesignPane design={makeDesign({ project: "C:/repo", target: { appId: "desktop-app", name: "Desktop App" } })} />);
    await screen.findByRole("button", { name: "Drag to pan stage" });

    fireEvent.click(screen.getByRole("button", { name: "Interact" }));
    expect(hostMock.interactStart).toHaveBeenCalledWith("desktop-app", expect.any(HTMLElement));

    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(hostMock.interactEnd).toHaveBeenCalledWith("desktop-app", expect.any(HTMLElement), "C:/repo"));
    await waitFor(() => expect(document.querySelector<HTMLCanvasElement>("[data-app-snapshot] canvas")?.width).toBe(420));
  });
});

describe("DesignPane Clear button (#175)", () => {
  const sampleImage = { width: 400, height: 300, offsetX: 0, offsetY: 0, rgba: new Uint8ClampedArray(400 * 300 * 4) };

  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: sampleImage, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: sampleImage, error: null });
    hostMock.release.mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });

  it("clears draft items, active form, highlight, message, pan offset and displayed round without deleting history", async () => {
    const design = makeDesign({
      target: { appId: "desktop-app", name: "Desktop App" },
      highlight: { el: "E1", label: "Button" },
      message: "Round #1 sent.",
      rounds: [{ n: 1, status: "resolved", items: [{ id: "i1", op: "comment", comment: "Tighten padding" }] }],
    });
    render(<DesignPane design={design} />);
    const handle = await screen.findByRole("button", { name: "Drag to pan stage" });

    // Pan the stage
    fireEvent.pointerDown(handle, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 80 });
    fireEvent.pointerUp(window);
    expect(document.querySelector<HTMLElement>(".design-stage-canvas")?.style.transform).toBe("translate(40px, 30px)");

    // Open a pending form (Align opens a form immediately)
    fireEvent.click(screen.getByRole("button", { name: "Align" }));
    expect(document.querySelector(".design-form")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear design workspace" }));

    expect(design.setHighlight).toHaveBeenCalledWith(null);
    expect(design.setMessage).toHaveBeenCalledWith(null);
    expect(document.querySelector(".design-form")).toBeNull();
    await waitFor(() => expect(document.querySelector<HTMLElement>(".design-stage-canvas")?.style.transform).toMatch(/^translate\(0px(?:,\s*0px)?\)$/));
    // Active round is hidden from Current view, while design.rounds itself is untouched
    expect(screen.queryByRole("heading", { name: /Round #1/ })).toBeNull();
    expect(design.rounds).toHaveLength(1);
  });
});

describe("DesignPane drawer History tab (#176)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: null, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: null, error: null });
    hostMock.release.mockResolvedValue(undefined);
  });

  it("switches between Current and History tabs and keeps cleared rounds visible in History", () => {
    const design = makeDesign({
      target: { url: "http://localhost:5173/" },
      rounds: [
        { n: 1, status: "approved", items: [{ id: "i1", op: "comment", comment: "Older note", status: "done" }], note: "Applied in commit abc" },
        { n: 2, status: "resolved", items: [{ id: "i2", op: "text", from: "Save", to: "Apply", status: "done" }] },
      ],
    });
    render(<DesignPane design={design} />);

    fireEvent.click(screen.getByRole("button", { name: "Requests (2)" }));
    const currentTab = screen.getByRole("tab", { name: "Current" });
    const historyTab = screen.getByRole("tab", { name: "History (2)" });
    expect(currentTab.getAttribute("aria-selected")).toBe("true");
    expect(historyTab.getAttribute("aria-selected")).toBe("false");

    // Clear dismisses active round from Current, but History keeps all rounds
    fireEvent.click(screen.getByRole("button", { name: "Clear design workspace" }));
    expect(screen.queryByText(/Round #2/)).toBeNull();

    fireEvent.click(historyTab);
    expect(historyTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Round #2")).toBeInTheDocument();
    expect(screen.getByText("Round #1")).toBeInTheDocument();
    expect(screen.getByText("Applied in commit abc")).toBeInTheDocument();

    fireEvent.click(currentTab);
    expect(currentTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByText("Applied in commit abc")).toBeNull();
  });
});

describe("DesignPane top-bar Requests popover (#178)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: null, error: null });
    hostMock.interactStart.mockResolvedValue(undefined);
    hostMock.interactEnd.mockResolvedValue({ image: null, error: null });
    hostMock.release.mockResolvedValue(undefined);
  });

  it("keeps the drawer closed by default outside .design-body and toggles it from the header button", () => {
    render(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/" } })} />);

    const trigger = screen.getByRole("button", { name: "Requests" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog", { name: "Design requests" })).toBeNull();
    expect(document.querySelector(".design-body .design-drawer")).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Design requests" })).toBeInTheDocument();
    expect(document.querySelector(".design-body .design-drawer")).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog", { name: "Design requests" })).toBeNull();
  });

  it("closes on Escape (before exiting fullscreen) and on outside click, but stays open on inside click", () => {
    render(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/" } })} />);

    const pane = screen.getByLabelText("Design");
    const trigger = screen.getByRole("button", { name: "Requests" });

    // Enter fullscreen and open popover
    fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }));
    expect(pane.getAttribute("data-fullscreen")).toBe("true");
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Design requests" });

    // Clicking inside dialog keeps it open
    fireEvent.pointerDown(dialog);
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole("dialog", { name: "Design requests" })).toBeInTheDocument();

    // First Escape closes popover without exiting fullscreen
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Design requests" })).toBeNull();
    expect(pane.getAttribute("data-fullscreen")).toBe("true");

    // Second Escape exits fullscreen
    fireEvent.keyDown(window, { key: "Escape" });
    expect(pane.getAttribute("data-fullscreen")).toBe("false");

    // Outside click closes popover
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Design requests" })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Design requests" })).toBeNull();
  });

  it("auto-opens the popover when marking on the canvas opens DesignItemForm and updates the badge count", async () => {
    render(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/" } })} />);

    expect(screen.queryByRole("dialog", { name: "Design requests" })).toBeNull();
    const surface = document.querySelector<HTMLElement>(".design-surface")!;
    expect(surface).not.toBeNull();
    surface.setPointerCapture = vi.fn();
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });

    // Default tool is Comment: clicking the surface opens DesignItemForm and auto-opens the popover
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(surface, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });

    expect(await screen.findByRole("dialog", { name: "Design requests" })).toBeInTheDocument();
    expect(document.querySelector(".design-form")).not.toBeNull();

    // Submitting a draft item increments the Requests badge
    const textarea = document.querySelector<HTMLTextAreaElement>(".design-form textarea")!;
    fireEvent.change(textarea, { target: { value: "Increase spacing" } });
    fireEvent.submit(document.querySelector(".design-form")!);

    expect(await screen.findByRole("button", { name: "Requests (1)" })).toBeInTheDocument();
  });
});
