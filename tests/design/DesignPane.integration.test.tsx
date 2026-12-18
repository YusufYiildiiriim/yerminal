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
    // With no target the stage says how to set the design MCP up and open design mode (#180).
    expect(screen.getByText("claude mcp add -s user yerminal-design -- npx -y @yerminal/design-mcp")).toBeInTheDocument();
    expect(screen.getByText(/^Use yerminal-design-mcp: open/)).toBeInTheDocument();

    rerender(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/preview" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("localhost:5173");

    rerender(<DesignPane design={makeDesign({ target: { appId: "design-launch-1", launched: true, name: "MyApp" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("MyApp");
  });
});

describe("DesignPane stage view: move, size and zoom (#171, #183)", () => {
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

  const snapshot = () => document.querySelector<HTMLCanvasElement>("[data-app-snapshot] canvas");
  const stageEl = () => document.querySelector<HTMLElement>(".design-stage")!;
  const canvasEl = () => document.querySelector<HTMLElement>(".design-stage-canvas")!;
  /** Holds Space over the stage while `run` runs (the view key). */
  const withSpace = (run: () => void) => {
    fireEvent.pointerEnter(stageEl());
    fireEvent.keyDown(window, { code: "Space", key: " " });
    run();
    fireEvent.keyUp(window, { code: "Space", key: " " });
  };
  const drag = (target: Element, from: [number, number], to: [number, number], init: { button?: number; altKey?: boolean } = {}) => {
    fireEvent.pointerDown(target, { button: 0, ...init, clientX: from[0], clientY: from[1] });
    fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
    fireEvent.pointerUp(window);
  };

  it("moves the view with Space+drag or a middle-button drag; plain and Alt drags stay for marking (#183)", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);
    await waitFor(() => expect(snapshot()).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Drag to pan stage" })).toBeNull();
    const surface = document.querySelector(".design-surface")!;

    drag(surface, [100, 100], [140, 125]);
    expect(canvasEl().style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1\)$/);

    drag(surface, [100, 100], [140, 125], { altKey: true });
    expect(canvasEl().style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1\)$/);

    withSpace(() => drag(surface, [100, 100], [140, 125]));
    expect(canvasEl().style.transform).toBe("translate(40px, 25px) scale(1)");
    expect(stageEl().getAttribute("data-space")).toBeNull();

    drag(surface, [0, 0], [10, 5], { button: 1 });
    expect(canvasEl().style.transform).toBe("translate(50px, 30px) scale(1)");
    expect(canvasEl().querySelector("[data-app-snapshot]")).not.toBeNull();
    expect(canvasEl().querySelector(".design-surface")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reset stage view" }));
    expect(canvasEl().style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1\)$/);
    expect(screen.queryByRole("button", { name: "Reset stage view" })).toBeNull();
  });

  it("gives the target a real size from a preset or an Alt+right drag and takes a new frame at that size (#183)", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);
    await waitFor(() => expect(snapshot()).not.toBeNull());
    expect(hostMock.capture).toHaveBeenCalledTimes(1);
    expect(hostMock.capture).toHaveBeenLastCalledWith("desktop-app", expect.any(Function), "C:/repo");

    fireEvent.change(screen.getByRole("combobox", { name: "Target size" }), { target: { value: "phone" } });
    const box = document.querySelector<HTMLElement>(".design-target")!;
    expect(box.style.width).toBe("390px");
    expect(box.style.height).toBe("844px");
    await waitFor(() => expect(hostMock.capture).toHaveBeenCalledTimes(2));

    withSpace(() => drag(stageEl(), [10, 10], [40, 30], { button: 2 }));
    expect(box.style.width).toBe("420px");
    expect(box.style.height).toBe("864px");
    await waitFor(() => expect(hostMock.capture).toHaveBeenCalledTimes(3));

    drag(document.querySelector("[data-edge=right]")!, [0, 0], [-20, 50]);
    expect(box.style.width).toBe("400px");
    expect(box.style.height).toBe("864px");
  });

  it("zooms the view with Ctrl+wheel and the zoom buttons without resizing the target (#183)", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);
    await waitFor(() => expect(snapshot()).not.toBeNull());

    fireEvent.wheel(stageEl(), { ctrlKey: true, deltaY: -100 });
    expect(canvasEl().style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1.1\)$/);
    fireEvent.wheel(stageEl(), { deltaY: -100 });
    expect(canvasEl().style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1.1\)$/);

    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByLabelText("Zoom").textContent).toBe("88%");
    expect(hostMock.capture).toHaveBeenCalledTimes(1);
  });

  it("leaves Space alone in text fields and outside the stage, and stops its default over the stage", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);
    await waitFor(() => expect(snapshot()).not.toBeNull());
    const field = document.body.appendChild(document.createElement("textarea"));
    expect(fireEvent.keyDown(window, { code: "Space", key: " " })).toBe(true);
    fireEvent.pointerEnter(stageEl());
    expect(fireEvent.keyDown(field, { code: "Space", key: " " })).toBe(true);
    expect(fireEvent.keyDown(window, { code: "Space", key: " " })).toBe(false);
    expect(stageEl().getAttribute("data-space")).toBe("true");
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(stageEl().getAttribute("data-space")).toBeNull();
    field.remove();
  });

  it("collapses the tools to give the target room and brings them back", async () => {
    render(<DesignPane design={makeDesign({ target: { appId: "desktop-app", name: "Desktop App" } })} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide design tools" }));
    expect(screen.queryByRole("button", { name: "Align" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show design tools" }));
    expect(screen.getByRole("button", { name: "Align" })).not.toBeNull();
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
    await waitFor(() => expect(document.querySelector("[data-app-snapshot] canvas")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const canvas = document.querySelector<HTMLElement>(".design-stage-canvas")!;
    expect(canvas.style.transform).toContain("scale(1.25)");

    fireEvent.click(screen.getByRole("button", { name: "Interact" }));
    expect(hostMock.interactStart).toHaveBeenCalledWith("desktop-app", expect.any(Function));
    // The real window cannot be scaled: the view is at 100% while interacting.
    expect(canvas.style.transform).toContain("scale(1)");

    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(hostMock.interactEnd).toHaveBeenCalledWith("desktop-app", expect.any(Function), "C:/repo"));
    expect(canvas.style.transform).toContain("scale(1.25)");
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
    await waitFor(() => expect(document.querySelector("[data-app-snapshot] canvas")).not.toBeNull());

    // Move the view (middle-button drag)
    fireEvent.pointerDown(document.querySelector(".design-stage")!, { button: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 80 });
    fireEvent.pointerUp(window);
    expect(document.querySelector<HTMLElement>(".design-stage-canvas")?.style.transform).toBe("translate(40px, 30px) scale(1)");

    // Open a pending form (Align opens a form immediately)
    fireEvent.click(screen.getByRole("button", { name: "Align" }));
    expect(document.querySelector(".design-form")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear design workspace" }));

    expect(design.setHighlight).toHaveBeenCalledWith(null);
    expect(design.setMessage).toHaveBeenCalledWith(null);
    expect(document.querySelector(".design-form")).toBeNull();
    await waitFor(() => expect(document.querySelector<HTMLElement>(".design-stage-canvas")?.style.transform).toMatch(/^translate\(0px(, 0px)?\) scale\(1\)$/));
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

describe("DesignPane Behavior tool (#185)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    hostMock.capture.mockResolvedValue({ image: null, error: null });
    hostMock.release.mockResolvedValue(undefined);
  });

  it("opens a form for a problem a still frame cannot show and sends it as a behavior request", async () => {
    const design = makeDesign({ target: { url: "http://localhost:5173/" } });
    render(<DesignPane design={design} />);

    fireEvent.click(screen.getByRole("button", { name: "Behavior" }));
    const form = screen.getByRole("form", { name: "Request details" });
    fireEvent.submit(form);
    expect(screen.getByRole("alert").textContent).toBe("Say what happens");

    fireEvent.change(screen.getByLabelText("What happens"), { target: { value: "The layout jumps for a moment" } });
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "Home -> Settings" } });
    fireEvent.change(screen.getByLabelText("Steps (optional)"), { target: { value: "Open Home, click Settings" } });
    fireEvent.change(screen.getByLabelText("Expected (optional)"), { target: { value: "No jump" } });
    fireEvent.submit(form);

    expect(screen.getByText("Behavior: Home -> Settings - The layout jumps for a moment")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    await waitFor(() => expect(design.send).toHaveBeenCalled());
    const [, items] = vi.mocked(design.send).mock.calls[0];
    expect(items).toEqual([
      { id: "i1", op: "behavior", comment: "The layout jumps for a moment", trigger: "Home -> Settings", steps: "Open Home, click Settings", expected: "No jump", area: undefined },
    ]);
  });
});
