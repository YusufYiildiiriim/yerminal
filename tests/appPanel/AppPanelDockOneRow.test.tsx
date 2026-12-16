import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { settle } from "./AppPanelDock.helpers";

function withState(state: { apps: string[]; active: string | null }) {
  tauri.invoke.mockImplementation(async (command: string, args?: { id?: string }) => {
    if (command === "app_panel_state") return state;
    if (command === "app_panel_activate") return { ...state, active: args?.id ?? null };
    return undefined;
  });
}

describe("AppPanelDock headerless app view and launcher header", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    tauri.invoke.mockReset();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 1000, top: 112, width: 380, height: 700, right: 1380, bottom: 812, x: 1000, y: 112, toJSON: () => ({}) } as DOMRect);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const mount = () => render(<AppPanelDock open onClose={() => undefined} />);

  it("hides the header while an app is shown so content takes the full height", async () => {
    withState({ apps: ["x", "youtube"], active: "x" });
    mount();
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-headerless")).toBe("true"));
    expect(document.querySelector(".app-panel-header")).toBeNull();
    expect(screen.queryAllByRole("tablist")).toHaveLength(0);
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("shows the Apps header when no app is open, and hides it once an app is active", async () => {
    withState({ apps: [], active: null });
    const first = mount();
    expect(screen.getByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(document.querySelector(".app-panel-content")?.getAttribute("data-headerless")).toBe("false");
    expect(screen.getByRole("button", { name: "Add app…" })).toBeTruthy();
    first.unmount();

    withState({ apps: ["x"], active: "x" });
    mount();
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-headerless")).toBe("true"));
    expect(screen.queryByRole("heading", { name: "Apps" })).toBeNull();
  });

  it("draws the selection with the Apps header while browse is open, and returns to headerless on pick", async () => {
    withState({ apps: ["x"], active: "x" });
    const view = render(<AppPanelDock open browse onClose={() => undefined} />);
    expect(await screen.findByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show X" })).toBeTruthy();
    view.rerender(<AppPanelDock open browse={false} onClose={() => undefined} />);
    await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-headerless")).toBe("true"));
    expect(screen.queryByRole("heading", { name: "Apps" })).toBeNull();
  });

  it("exposes placement choices in the right-rail context menu", async () => {
    withState({ apps: ["x"], active: "x" });
    const onPlacementChange = vi.fn();
    const view = render(<AppPanelDock open onClose={() => undefined} onPlacementChange={onPlacementChange} />);
    await settle();
    view.rerender(<AppPanelDock open onClose={() => undefined} onPlacementChange={onPlacementChange} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);

    const menu = await screen.findByRole("menu", { name: "X" });
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Split right" }));
    expect(onPlacementChange).toHaveBeenCalledWith({ mode: "split", edge: "right", ratio: 0.5 });
  });
});
