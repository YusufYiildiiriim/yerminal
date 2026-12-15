import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PanelState = { apps: string[]; active: string | null; free?: string[] };
type StateListener = (event: { payload: PanelState }) => void;

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  listeners: new Map<string, StateListener>(),
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import * as hostCommands from "../../src/features/app-panel/hostCommands";
import { settle } from "./AppPanelDock.helpers";

describe("AppPanelDock context menu seq deduplication", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    tauri.invoke.mockReset();
    tauri.listeners.clear();
    tauri.listen.mockReset();
    tauri.listen.mockImplementation(async (eventName: string, cb: StateListener) => {
      tauri.listeners.set(eventName, cb);
      return () => { tauri.listeners.delete(eventName); };
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 1000, top: 112, width: 380, height: 700, right: 1380, bottom: 812, x: 1000, y: 112, toJSON: () => ({}),
    } as DOMRect);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stays closed after clicking Free window even when backend returns a fresh apps array, and reopens on a new seq", async () => {
    let state: PanelState = { apps: ["x"], active: "x", free: [] };
    tauri.invoke.mockImplementation(async (command: string, args?: { id?: string; free?: boolean }) => {
      if (command === "app_panel_state") return { ...state, apps: [...state.apps] };
      if (command === "app_panel_set_mode") {
        const others = (state.free ?? []).filter((id) => id !== args?.id);
        state = {
          apps: [...state.apps],
          active: state.active,
          free: args?.free ? [...others, args.id as string] : others,
        };
        return { ...state, apps: [...state.apps] };
      }
      return undefined;
    });

    const view = render(<AppPanelDock open onClose={() => undefined} />);
    await settle();

    const firstRequest = { id: "x", top: 100, left: 900, seq: 1 };
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={firstRequest} />);

    const menu = await screen.findByRole("menu", { name: "X" });
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: /Free window/ }));

    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_mode", expect.objectContaining({ id: "x", free: true })));
    await settle();
    expect(screen.queryByRole("menu")).toBeNull();

    // A subsequent app-panel-state event with a fresh apps array must not reopen seq 1.
    await act(async () => {
      tauri.listeners.get("app-panel-state")?.({ payload: { apps: ["x"], active: "x", free: ["x"] } });
    });
    expect(screen.queryByRole("menu")).toBeNull();

    // A new right-click with a new seq reopens the menu.
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 120, left: 900, seq: 2 }} />);
    expect(await screen.findByRole("menu", { name: "X" })).not.toBeNull();
  });

  it("stays closed after selecting a placement option when app-panel-state refreshes, and reopens on a new seq", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x", free: [] };
      return undefined;
    });

    const onPlacementChange = vi.fn();
    const view = render(<AppPanelDock open onClose={() => undefined} onPlacementChange={onPlacementChange} />);
    await settle();

    const firstRequest = { id: "x", top: 100, left: 900, seq: 1 };
    view.rerender(<AppPanelDock open onClose={() => undefined} onPlacementChange={onPlacementChange} contextMenuRequest={firstRequest} />);

    const menu = await screen.findByRole("menu", { name: "X" });
    const placementOption = within(menu).getByRole("menuitemradio", { name: /Full stage/i });
    fireEvent.click(placementOption);

    expect(onPlacementChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();

    await act(async () => {
      tauri.listeners.get("app-panel-state")?.({ payload: { apps: ["x"], active: "x", free: [] } });
    });
    expect(screen.queryByRole("menu")).toBeNull();

    view.rerender(<AppPanelDock open onClose={() => undefined} onPlacementChange={onPlacementChange} contextMenuRequest={{ id: "x", top: 120, left: 900, seq: 2 }} />);
    expect(await screen.findByRole("menu", { name: "X" })).not.toBeNull();
  });

  it("pre-hides the native window before mounting the context menu and releases the hold on close", async () => {
    tauri.invoke.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x", free: [] };
      return undefined;
    });
    let resolveHide!: (release: () => void) => void;
    const release = vi.fn();
    vi.spyOn(hostCommands, "prepareOverlayHide").mockImplementation(() => new Promise((res) => { resolveHide = res; }));

    const view = render(<AppPanelDock open onClose={() => undefined} />);
    await settle();

    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);
    expect(screen.queryByRole("menu")).toBeNull();

    await act(async () => { resolveHide(release); });
    const menu = await screen.findByRole("menu", { name: "X" });
    expect(release).not.toHaveBeenCalled();

    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: /Free window/ }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
