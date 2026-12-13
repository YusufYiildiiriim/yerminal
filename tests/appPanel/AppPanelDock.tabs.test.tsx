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

    // The page names an app by its id only: no url, no title hint, no path.
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_open", { id: "youtube-music", rect: RECT }));
    expect(await screen.findByRole("heading", { name: "YouTube Music" })).toBeTruthy();
  });

  it("shows the catalog as the empty state so no one types a path", () => {
    setup();
    const names = screen.getAllByRole("button", { name: /^Open / }).map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(expect.arrayContaining(["Open YouTube Music", "Open YouTube", "Open X"]));
  });

  it("restores open apps from the backend and switches the shown one on a rail request", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["youtube-music", "x"], active: "x" };
      if (command === "app_panel_activate") return { apps: ["youtube-music", "x"], active: "youtube-music" };
      return undefined;
    });
    const view = render(<AppPanelDock open onClose={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "X" })).toBeTruthy();
    // Only the shown app is named in the header: the rail lists the others.
    expect(screen.queryByRole("heading", { name: "YouTube Music" })).toBeNull();
    view.rerender(<AppPanelDock open onClose={vi.fn()} activateRequest={{ id: "youtube-music", seq: 1 }} />);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_activate", { id: "youtube-music", rect: RECT }));
    expect(await screen.findByRole("heading", { name: "YouTube Music" })).toBeTruthy();
  });

  it("shows the shown app's rail mark next to its name: the chosen icon, or its initials", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["youtube-music", "x"], active: "youtube-music" } : undefined);
    const view = render(<AppPanelDock open onClose={vi.fn()} />);

    const title = await screen.findByRole("button", { name: "YouTube Music" });
    expect(title.querySelector(".app-panel-current-icon")?.textContent).toBe("YM");
    view.rerender(<AppPanelDock open onClose={vi.fn()} appIcons={{ "youtube-music": "music" }} />);
    expect(title.querySelector(".app-panel-current-icon svg")).not.toBeNull();
    expect(title.querySelector(".app-panel-current-icon")?.textContent).toBe("");
  });

  it("closes an app from its tab", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x" };
      if (command === "app_panel_close") return empty;
      return undefined;
    });
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Close X" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_close", { id: "x", rect: RECT }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "X" })).toBeNull());
  });

  it("drops the tab of a window that was closed outside the panel", async () => {
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["youtube-music", "x"], active: "x" } : undefined);
    setup();

    expect(await screen.findByRole("heading", { name: "X" })).toBeTruthy();
    await waitFor(() => expect(events.handlers.has("app-panel-state")).toBe(true));
    act(() => events.handlers.get("app-panel-state")?.({ payload: { apps: ["youtube-music"], active: "youtube-music" } }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "X" })).toBeNull());
    expect(screen.getByRole("heading", { name: "YouTube Music" })).toBeTruthy();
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
    // No onBrowseChange: the selection stays open while the first launch is pending.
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
    await screen.findByRole("heading", { name: "X" });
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
