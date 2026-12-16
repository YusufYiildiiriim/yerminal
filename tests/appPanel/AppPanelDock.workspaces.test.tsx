import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { useWorkspaceApps } from "../../src/features/app-panel/useWorkspaceApps";
import { resetDock } from "./AppPanelDock.helpers";

const WORKSPACES = ["a", "b"];

/** The dock as App mounts it: marks, placement and scope come from the workspace hook. */
function Shell({ enabled, workspaceId }: { enabled: boolean; workspaceId: string }) {
  const apps = useWorkspaceApps({ enabled, workspaceId, workspaceIds: WORKSPACES });
  return <AppPanelDock open onClose={() => {}} placement={apps.placement} onPlacementChange={apps.setPlacement} appIcons={apps.icons} onAppIconChange={apps.setIcon} scope={apps.scope} />;
}

/** Backend double: one window per app id for the whole window, like the Rust registry. */
function backend() {
  let state: { apps: string[]; active: string | null } = { apps: [], active: null };
  tauri.invoke.mockImplementation(async (command: string, args?: { id?: string }) => {
    const id = args?.id ?? "";
    switch (command) {
      case "app_panel_state": return state;
      case "app_panel_open": state = { apps: state.apps.includes(id) ? state.apps : [...state.apps, id], active: id }; return state;
      case "app_panel_activate": state = { ...state, active: id }; return state;
      case "app_panel_close": { const apps = state.apps.filter((app) => app !== id); state = { apps, active: apps[apps.length - 1] ?? null }; return state; }
      default: return undefined;
    }
  });
}

const calls = (name: string) => tauri.invoke.mock.calls.filter(([command]) => command === name);
const hidden = () => calls("app_panel_set_visible").some(([, args]) => (args as { visible: boolean }).visible === false);

const activeApp = () => document.querySelector(".app-panel-content")?.getAttribute("data-active-app") ?? null;

async function launch(name: string, id: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Open ${name}` }));
  await waitFor(() => expect(activeApp()).toBe(id));
}

describe("AppPanelDock apps per workspace", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
    backend();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("reports the open apps once per change, not on every render (no render loop with a parent that stores them)", async () => {
    const reports: number[] = [];
    function Parent() {
      const apps = useWorkspaceApps({ enabled: true, workspaceId: "a", workspaceIds: WORKSPACES });
      const [, setOpen] = useState<unknown[]>([]);
      const onAppsChange = useCallback((next: unknown[]) => { reports.push(next.length); setOpen(next); }, []);
      return <AppPanelDock open onClose={() => {}} placement={apps.placement} onPlacementChange={apps.setPlacement} appIcons={apps.icons} onAppIconChange={apps.setIcon} scope={apps.scope} onAppsChange={onAppsChange} />;
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<Parent />);
    await launch("YouTube", "youtube");
    await new Promise((r) => setTimeout(r, 50));
    const settled = reports.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(reports.length).toBe(settled);
    expect(settled).toBeLessThan(10);
    expect(error.mock.calls.some(([m]) => String(m).includes("Maximum update depth"))).toBe(false);
  });

  it("keeps the same hosted apps for every workspace while the setting is off", async () => {
    const view = render(<Shell enabled={false} workspaceId="a" />);
    await launch("YouTube", "youtube");
    tauri.invoke.mockClear();

    view.rerender(<Shell enabled={false} workspaceId="b" />);
    await waitFor(() => expect(activeApp()).toBe("youtube"));
    await new Promise((r) => setTimeout(r, 30));
    expect(calls("app_panel_activate")).toEqual([]);
    expect(hidden()).toBe(false);
  });

  it("shows each workspace's own apps and hides, never closes, the other workspace's window", async () => {
    const view = render(<Shell enabled workspaceId="a" />);
    await launch("YouTube", "youtube");
    tauri.invoke.mockClear();

    // Workspace b has no app: the selection comes back and YouTube's window is hidden, not closed.
    view.rerender(<Shell enabled workspaceId="b" />);
    await screen.findByRole("button", { name: "Open YouTube" });
    expect(activeApp()).toBeNull();
    await waitFor(() => expect(hidden()).toBe(true));
    expect(calls("app_panel_close")).toEqual([]);

    await launch("X", "x");
    tauri.invoke.mockClear();

    // Back in a: its YouTube window is brought forward in place of b's X, which stays hosted.
    view.rerender(<Shell enabled workspaceId="a" />);
    await waitFor(() => expect(calls("app_panel_activate")).toEqual([["app_panel_activate", { id: "youtube", rect: expect.any(Object) }]]));
    await waitFor(() => expect(activeApp()).toBe("youtube"));
    expect(calls("app_panel_close")).toEqual([]);

    // And b gets its X back the same way.
    tauri.invoke.mockClear();
    view.rerender(<Shell enabled workspaceId="b" />);
    await waitFor(() => expect(calls("app_panel_activate")).toEqual([["app_panel_activate", { id: "x", rect: expect.any(Object) }]]));
    await waitFor(() => expect(activeApp()).toBe("x"));
    expect(calls("app_panel_close")).toEqual([]);
  });

  it("gives apps opened while the setting was off to the workspace active when it is turned on", async () => {
    const view = render(<Shell enabled={false} workspaceId="a" />);
    await launch("YouTube", "youtube");

    view.rerender(<Shell enabled workspaceId="a" />);
    await waitFor(() => expect(activeApp()).toBe("youtube"));
    tauri.invoke.mockClear();

    view.rerender(<Shell enabled workspaceId="b" />);
    await screen.findByRole("button", { name: "Open YouTube" });
    await waitFor(() => expect(hidden()).toBe(true));
  });
});
