import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DesignItemForm, NO_GHOST } from "../../src/features/design/DesignItemForm";
import { DesignSurface } from "../../src/features/design/DesignSurface";
import { DesignToolbar } from "../../src/features/design/DesignToolbar";
import { useDesignHost } from "../../src/features/design/useDesignHost";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DesignToolbar Interact tool", () => {
  it("renders Interact as the first tool button and selects it on click", () => {
    const onTool = vi.fn();
    render(
      <DesignToolbar
        tool="move"
        shape="rect"
        onTool={onTool}
        onShape={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveTextContent("Interact");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(buttons[0]);
    expect(onTool).toHaveBeenCalledWith("interact");
  });

  it("marks Interact as pressed when active", () => {
    render(
      <DesignToolbar
        tool="interact"
        shape="rect"
        onTool={vi.fn()}
        onShape={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const interactBtn = screen.getByRole("button", { name: "Interact" });
    expect(interactBtn.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("DesignItemForm in interact mode", () => {
  it("renders nothing when tool is interact", () => {
    const { container } = render(
      <DesignItemForm
        tool="interact"
        ghost={NO_GHOST}
        onGhost={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("DesignSurface in interact mode", () => {
  it("sets data-interact='true' and ignores pointer clicks/drags without calling onMark or onGhost", () => {
    const onMark = vi.fn();
    const onGhost = vi.fn();
    const { container } = render(
      <DesignSurface
        tool="interact"
        shape="rect"
        items={[]}
        area={{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }}
        ghost={NO_GHOST}
        highlight={null}
        onMark={onMark}
        onGhost={onGhost}
      />,
    );

    const surface = container.querySelector("[data-design-surface]") as HTMLDivElement;
    expect(surface).not.toBeNull();
    expect(surface.getAttribute("data-interact")).toBe("true");
    expect(container.querySelector(".design-ghost")).toBeNull();
    expect(container.querySelector(".design-ghost-grip")).toBeNull();

    surface.setPointerCapture = vi.fn();
    surface.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 400,
      bottom: 300,
      width: 400,
      height: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 150, clientY: 150 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 150, clientY: 150 });

    expect(onMark).not.toHaveBeenCalled();
    expect(onGhost).not.toHaveBeenCalled();
    expect(surface.setPointerCapture).not.toHaveBeenCalled();
  });
});

describe("useDesignHost interactStart / interactEnd", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "app_panel_snapshot") {
        const buf = new ArrayBuffer(20);
        const view = new DataView(buf);
        view.setUint32(0, 1, true);
        view.setUint32(4, 1, true);
        view.setInt32(8, 0, true);
        view.setInt32(12, 0, true);
        return new Uint8Array(buf);
      }
      return undefined;
    });
  });

  function makeFrame(): HTMLDivElement {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({
      left: 20,
      top: 40,
      right: 420,
      bottom: 340,
      width: 400,
      height: 300,
      x: 20,
      y: 40,
      toJSON: () => ({}),
    });
    return el;
  }

  it("places and shows the native host window on interactStart", async () => {
    const { result } = renderHook(() => useDesignHost());
    const frame = makeFrame();

    await act(async () => {
      await result.current.interactStart("notepad", frame);
    });

    const commands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(commands).toEqual(["app_panel_place", "app_panel_set_visible"]);

    const [, placeArgs] = vi.mocked(invoke).mock.calls[0];
    expect(placeArgs).toMatchObject({
      rect: { x: 20, y: 40, width: 400, height: 300 },
    });

    const [, visibleArgs] = vi.mocked(invoke).mock.calls[1];
    expect(visibleArgs).toMatchObject({ visible: true });
  });

  it("captures snapshot and UIA scan before hiding the host window on interactEnd", async () => {
    const { result } = renderHook(() => useDesignHost());
    const frame = makeFrame();

    let captureResult: Awaited<ReturnType<typeof result.current.interactEnd>> | undefined;
    await act(async () => {
      captureResult = await result.current.interactEnd("notepad", frame, "C:/repo");
    });

    const commands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(commands).toEqual(["app_panel_snapshot", "design_scan", "app_panel_set_visible"]);

    const [, scanArgs] = vi.mocked(invoke).mock.calls[1];
    expect(scanArgs).toEqual({ project: "C:/repo" });

    const [, hideArgs] = vi.mocked(invoke).mock.calls[2];
    expect(hideArgs).toMatchObject({ visible: false });
    expect(captureResult?.image).not.toBeNull();
    expect(captureResult?.error).toBeNull();
  });
});
