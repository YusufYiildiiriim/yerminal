import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
const events = vi.hoisted(() => ({ handlers: new Map<string, (event: { payload: unknown }) => void>() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.handlers.set(name, handler);
    return () => events.handlers.delete(name);
  }),
}));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { dialogAt, frame, RECT, resetDock, setup, settle } from "./AppPanelDock.helpers";

describe("AppPanelDock", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("hides the hosted window while an HTML dialog is open and shows it again afterwards", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["x"], active: "x" } : undefined);
    setup();
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
    tauri.invoke.mockClear();

    const dialog = document.createElement("section");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    await act(async () => { document.body.appendChild(dialog); await new Promise((r) => setTimeout(r, 30)); });
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: false, seq: expect.any(Number) }));

    await act(async () => { dialog.remove(); await new Promise((r) => setTimeout(r, 30)); });
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: true, seq: expect.any(Number) }));
  });

  it("hides the hosted window while the app selection is open", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["x"], active: "x" } : undefined);
    const view = render(<AppPanelDock open onClose={() => {}} />);
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
    tauri.invoke.mockClear();

    view.rerender(<AppPanelDock open browse onClose={() => {}} />);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: false, seq: expect.any(Number) }));
    view.rerender(<AppPanelDock open onClose={() => {}} />);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: true, seq: expect.any(Number) }));
  });

  it("hides the hosted window when the dock is collapsed", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["x"], active: "x" } : undefined);
    const view = render(<AppPanelDock open onClose={() => {}} />);
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
    tauri.invoke.mockClear();
    view.rerender(<AppPanelDock open={false} onClose={() => {}} />);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: false, seq: expect.any(Number) }));
  });

  describe("dialog over the hosted window", () => {
    const hosted = async (extra: Record<string, unknown> = {}) => {
      const draws = vi.fn();
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: draws,
      } as unknown as CanvasRenderingContext2D);
      tauri.invoke.mockImplementation(async (command: string) => {
        if (command === "app_panel_state") return { apps: ["x"], active: "x" };
        if (command in extra) return extra[command];
        return undefined;
      });
      setup();
      await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
      tauri.invoke.mockClear();
      return draws;
    };
    const calls = (name: string) => tauri.invoke.mock.calls.filter(([command]) => command === name);
    const hides = () => calls("app_panel_set_visible").filter(([, args]) => (args as { visible: boolean }).visible === false);

    it("keeps the window when the dialog does not reach the dock content", async () => {
      await hosted({ app_panel_snapshot: frame(4, 4) });
      await act(async () => { document.body.appendChild(dialogAt("200,100,600,500")); await settle(); });
      expect(hides()).toHaveLength(0);
      expect(calls("app_panel_snapshot")).toHaveLength(0);
      expect(document.querySelector("[data-app-snapshot]")).toBeNull();
    });

    it("takes one frame before hiding when the dialog overlaps, shows it in the dock and drops it afterwards", async () => {
      const draws = await hosted({ app_panel_snapshot: frame(4, 4) });
      const dialog = dialogAt("800,100,600,500");
      await act(async () => { document.body.appendChild(dialog); await settle(); });

      expect(calls("app_panel_snapshot")).toHaveLength(1);
      const order = tauri.invoke.mock.calls.map(([command]) => command);
      expect(order.indexOf("app_panel_snapshot")).toBeLessThan(order.indexOf("app_panel_set_visible"));
      const canvas = document.querySelector<HTMLCanvasElement>("[data-app-snapshot] canvas");
      expect(canvas).not.toBeNull();
      expect(canvas?.closest(".app-panel-content")).not.toBeNull();
      expect(draws).toHaveBeenCalledTimes(1);

      await act(async () => { dialog.remove(); await settle(); });
      expect(calls("app_panel_set_visible").some(([, args]) => (args as { visible: boolean }).visible === true)).toBe(true);
      expect(document.querySelector("[data-app-snapshot]")).toBeNull();
      expect(calls("app_panel_snapshot")).toHaveLength(1);
    });

    it("draws the frame at the window's own rectangle inside the dock, not stretched over it", async () => {
      await hosted({ app_panel_snapshot: frame(300, 500, 40, 100) });
      await act(async () => { document.body.appendChild(dialogAt("800,100,600,500")); await settle(); });
      const canvas = document.querySelector<HTMLCanvasElement>("[data-app-snapshot] canvas");
      expect(canvas).not.toBeNull();
      const ratio = window.devicePixelRatio || 1;
      expect(canvas?.style.left).toBe(`${40 / ratio}px`);
      expect(canvas?.style.top).toBe(`${100 / ratio}px`);
      expect(canvas?.style.width).toBe(`${300 / ratio}px`);
      expect(canvas?.style.height).toBe(`${500 / ratio}px`);
    });

    it("puts the window back on the whole dock content box after it is shown again", async () => {
      await hosted({ app_panel_snapshot: frame(4, 4) });
      const dialog = dialogAt("800,100,600,500");
      await act(async () => { document.body.appendChild(dialog); await settle(); });
      await act(async () => { dialog.remove(); await settle(); });

      const order = tauri.invoke.mock.calls.map(([command, args]) => ({ command, args: args as Record<string, unknown> }));
      const shown = order.findLastIndex(({ command, args }) => command === "app_panel_set_visible" && args.visible === true);
      expect(shown).toBeGreaterThan(-1);
      const placed = order.slice(shown + 1).filter(({ command }) => command === "app_panel_place");
      expect(placed.length).toBeGreaterThan(0);
      const ratio = window.devicePixelRatio || 1;
      expect(placed.at(-1)?.args.rect).toEqual({
        x: RECT.x * ratio,
        y: RECT.y * ratio,
        width: RECT.width * ratio,
        height: RECT.height * ratio,
      });
    });

    it("falls back to a plain note when the frame could not be taken", async () => {
      await hosted();
      await act(async () => { document.body.appendChild(dialogAt("800,100,600,500")); await settle(); });
      expect(hides()).toHaveLength(1);
      expect(screen.getByText("Hidden while a dialog is open")).toBeTruthy();
      expect(document.querySelector("canvas")).toBeNull();
    });

    it("does not take a frame when the dock is collapsed", async () => {
      tauri.invoke.mockImplementation(async (command: string) =>
        command === "app_panel_state" ? { apps: ["x"], active: "x" } : command === "app_panel_snapshot" ? frame(4, 4) : undefined);
      const view = render(<AppPanelDock open onClose={() => {}} />);
      await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
      await settle();
      tauri.invoke.mockClear();
      view.rerender(<AppPanelDock open={false} onClose={() => {}} />);
      await settle();
      expect(calls("app_panel_snapshot")).toHaveLength(0);
      expect(hides()).toHaveLength(1);
    });

    it("does not hide for a menu that stays outside the content", async () => {
      await hosted({ app_panel_snapshot: frame(4, 4) });
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.setAttribute("data-box", "10,10,200,300");
      await act(async () => { document.body.appendChild(menu); await settle(); });
      expect(hides()).toHaveLength(0);
    });
  });

  describe("app selection races", () => {
    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const visibleCalls = () => tauri.invoke.mock.calls
      .filter(([command]) => command === "app_panel_set_visible")
      .map(([, args]) => (args as { visible: boolean }).visible);

    /** An active app in the panel, laid out, with the mount traffic cleared and a drawable canvas. */
    const activeDock = async (routes: (command: string, args: Record<string, unknown>) => unknown) => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData: () => undefined,
      } as unknown as CanvasRenderingContext2D);
      tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) =>
        command === "app_panel_state" ? { apps: ["x"], active: "x" } : routes(command, args ?? {}));
      const view = render(<AppPanelDock open onClose={() => {}} />);
      await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("x"));
      await settle();
      tauri.invoke.mockClear();
      return view;
    };

    it("hides the window at once for the selection, without waiting for or taking a still frame", async () => {
      // A capture that would never come back must not keep the window over the selection.
      const capture = deferred<ArrayBuffer>();
      const view = await activeDock((command) => (command === "app_panel_snapshot" ? capture.promise : undefined));

      view.rerender(<AppPanelDock open browse onClose={() => {}} />);
      await act(async () => { await settle(); });
      expect(visibleCalls()).toEqual([false]);
      expect(tauri.invoke.mock.calls.some(([command]) => command === "app_panel_snapshot")).toBe(false);
    });

    it("draws neither a still frame nor the hidden note over the selection", async () => {
      // The frame is absolutely placed in the content box: drawn there, it would cover the selection.
      const view = await activeDock((command) => (command === "app_panel_snapshot" ? frame(4, 4) : undefined));
      const dialog = dialogAt("800,100,600,500");
      await act(async () => { document.body.appendChild(dialog); await settle(); });
      expect(document.querySelector("[data-app-snapshot] canvas")).not.toBeNull();

      view.rerender(<AppPanelDock open browse onClose={() => {}} />);
      await act(async () => { await settle(); });
      expect(screen.getByRole("group", { name: "Apps" })).toBeTruthy();
      expect(document.querySelector("[data-app-snapshot]")).toBeNull();
      expect(screen.queryByText("Hidden while a dialog is open")).toBeNull();
      dialog.remove();
    });

    it("numbers every hide and show upward, so the backend can drop a late older show after the newer hide", async () => {
      const view = await activeDock(() => undefined);

      view.rerender(<AppPanelDock open browse onClose={() => {}} />);
      view.rerender(<AppPanelDock open onClose={() => {}} />);
      view.rerender(<AppPanelDock open browse onClose={() => {}} />);
      await act(async () => { await settle(); });

      const requests = tauri.invoke.mock.calls
        .filter(([command]) => command === "app_panel_set_visible" || command === "app_panel_place")
        .map(([command, args]) => ({ command, ...(args as { visible?: boolean; seq: number }) }));
      const seqs = requests.map((request) => request.seq);
      expect(seqs.every((seq) => typeof seq === "number")).toBe(true);
      // Placement and hide/show share one counter, in the order the page sends them.
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(new Set(seqs).size).toBe(seqs.length);
      const visibility = requests.filter((request) => request.command === "app_panel_set_visible");
      expect(visibility.map((request) => request.visible)).toEqual([false, true, false]);
      // The selection is open at the end: its hide carries the highest number of all.
      expect(visibility.at(-1)?.seq).toBe(Math.max(...seqs));
    });

    it("drops a placement request from a show that was still in flight when the selection opened", async () => {
      let releaseShow: (() => void) | null = null;
      let held = false;
      const view = await activeDock(async (command, args) => {
        if (command === "app_panel_set_visible" && args.visible === true && !held) {
          held = true;
          await new Promise<null>((resolve) => { releaseShow = () => resolve(null); });
          return null;
        }
        return undefined;
      });

      view.rerender(<AppPanelDock open browse onClose={() => {}} />);
      await waitFor(() => expect(visibleCalls()).toContain(false));
      await act(async () => { releaseShow?.(); await settle(); });

      expect(tauri.invoke.mock.calls.some(([command]) => command === "app_panel_place")).toBe(false);
      expect(visibleCalls()).not.toContain(true);
    });
  });
});
