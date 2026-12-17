import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { RECT, empty, resetDock, setup, settle } from "./AppPanelDock.helpers";

const activeContent = () => document.querySelector<HTMLElement>(".app-panel-content");

describe("AppPanelDock", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("offers the ready-made apps in the selection and opens one inside the dock content rect", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_open" ? { apps: ["youtube-music"], active: "youtube-music" } : empty);
    setup({ browse: true });

    const selection = screen.getByRole("group", { name: "Apps" });
    expect(within(selection).getAllByRole("button", { name: /^Open / }).map((item) => item.getAttribute("aria-label"))).toEqual(expect.arrayContaining(["Open YouTube Music", "Open YouTube", "Open X"]));
    fireEvent.click(within(selection).getByRole("button", { name: "Open YouTube Music" }));

    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_open", { id: "youtube-music", rect: RECT }));
    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("youtube-music"));
    expect(activeContent()?.getAttribute("data-headerless")).toBe("true");
    expect(document.querySelector(".app-panel-header")).toBeNull();
  });

  it("shows the catalog as the empty state so no one types a path", () => {
    setup();
    const names = screen.getAllByRole("button", { name: /^Open / }).map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(expect.arrayContaining(["Open YouTube Music", "Open YouTube", "Open X"]));
  });

  it("restores open apps from the backend, reports them to the rail, and switches on a rail request", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["youtube-music", "x"], active: "x" };
      if (command === "app_panel_activate") return { apps: ["youtube-music", "x"], active: "youtube-music" };
      return undefined;
    });
    const onAppsChange = vi.fn();
    const view = render(<AppPanelDock open onClose={vi.fn()} onAppsChange={onAppsChange} />);

    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("x"));
    expect(onAppsChange).toHaveBeenLastCalledWith(
      [
        { id: "youtube-music", name: "YouTube Music", realIcon: null },
        { id: "x", name: "X", realIcon: null },
      ],
      "x",
    );
    view.rerender(<AppPanelDock open onClose={vi.fn()} onAppsChange={onAppsChange} activateRequest={{ id: "youtube-music", seq: 1 }} />);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_activate", { id: "youtube-music", rect: RECT }));
    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("youtube-music"));
  });

  it("closes an app from its right-rail context menu (even when the panel is closed)", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x" };
      if (command === "app_panel_close") return empty;
      return undefined;
    });
    const view = render(<AppPanelDock open={false} onClose={vi.fn()} />);
    await settle();
    view.rerender(<AppPanelDock open={false} onClose={vi.fn()} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);

    const menu = await screen.findByRole("menu", { name: "X" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_close", expect.objectContaining({ id: "x" })));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("drops an app that was closed outside the panel", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["youtube-music", "x"], active: "x" } : undefined);
    setup();

    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("x"));
    await waitFor(() => expect(events.handlers.has("app-panel-state")).toBe(true));
    act(() => events.handlers.get("app-panel-state")?.({ payload: { apps: ["youtube-music"], active: "youtube-music" } }));
    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("youtube-music"));
  });

  it("sends the dock rect in device pixels using the webview pixel ratio", async () => {
    vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(1.5);
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_open" ? { apps: ["x"], active: "x" } : empty);
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Open X" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_open", expect.objectContaining({
      rect: { x: 1500, y: 168, width: 570, height: 1050 },
    })));
  });

  it("ignores a second launch while one is still opening", async () => {
    let finish: (value: unknown) => void = () => undefined;
    tauri.invoke.mockImplementation((command: string) =>
      command === "app_panel_open" ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(command === "app_panel_state" ? empty : undefined));
    render(<AppPanelDock open browse onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open X" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_open", expect.anything()));
    const item = screen.getByRole("button", { name: "Open YouTube" });
    fireEvent.click(item);
    fireEvent.click(item);
    expect(tauri.invoke.mock.calls.filter(([command]) => command === "app_panel_open")).toHaveLength(1);
    await act(async () => { finish({ apps: ["x"], active: "x" }); });
  });

  it("activates an app that is already open instead of opening it again", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x" };
      if (command === "app_panel_activate") return { apps: ["x"], active: "x" };
      return undefined;
    });
    setup({ browse: true });
    fireEvent.click(await screen.findByRole("button", { name: "Show X" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_activate", { id: "x", rect: RECT }));
    expect(tauri.invoke.mock.calls.filter(([command]) => command === "app_panel_open")).toHaveLength(0);
  });

  it("merges placement requests into one per frame and numbers them upward", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["x"], active: "x" } : undefined);
    setup();
    await waitFor(() => expect(activeContent()?.getAttribute("data-active-app")).toBe("x"));
    await settle();
    const places = () => tauri.invoke.mock.calls.filter(([command]) => command === "app_panel_place");
    const flush = () => { frames.splice(0).forEach((cb) => cb(0)); };
    flush();
    tauri.invoke.mockClear();

    for (let i = 0; i < 5; i += 1) window.dispatchEvent(new Event("resize"));
    expect(places()).toHaveLength(0);
    flush();
    expect(places()).toHaveLength(1);

    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    flush();
    expect(places()).toHaveLength(2);
    const seqs = places().map(([, args]) => (args as { seq: number }).seq);
    expect(seqs[1]).toBeGreaterThan(seqs[0]);
  });

  it("shows the start error in the panel instead of failing silently", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_open") throw "No supported browser found. Install Brave or Microsoft Edge.";
      return empty;
    });
    setup();
    fireEvent.click(screen.getAllByRole("button", { name: /^Open / })[0]);
    expect((await screen.findByRole("status")).textContent).toContain("No supported browser found");
  });
});
