import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";

function withState(state: { apps: string[]; active: string | null }) {
  tauri.invoke.mockImplementation(async (command: string, args?: { id?: string }) => {
    if (command === "app_panel_state") return state;
    if (command === "app_panel_activate") return { ...state, active: args?.id ?? null };
    return undefined;
  });
}

describe("AppPanelDock single row (shown app, placement, window mode)", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    tauri.invoke.mockReset();
    // A usable dock box, otherwise the dock does not ask the backend to activate anything.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 1000, top: 112, width: 380, height: 700, right: 1380, bottom: 812, x: 1000, y: 112, toJSON: () => ({}) } as DOMRect);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const mount = () => render(<AppPanelDock open onClose={() => undefined} />);

  it("has one header row holding the shown app, the placement menu and the window mode, in that order", async () => {
    withState({ apps: ["x", "youtube"], active: "x" });
    mount();
    await screen.findByRole("heading", { name: "X" });
    const header = document.querySelector(".app-panel-header") as HTMLElement;
    const order = [...header.children].map((el) => el.classList.contains("app-panel-title") ? "title" : el.classList.contains("app-placement") ? "placement" : (el as HTMLElement).getAttribute("aria-label"));
    expect(order).toEqual(["title", "placement", "Design", "Free window"]);
  });

  it("has no tab strip: the selection switches apps", async () => {
    withState({ apps: ["x", "youtube"], active: "x" });
    mount();
    await screen.findByRole("heading", { name: "X" });
    expect(screen.queryAllByRole("tablist")).toHaveLength(0);
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "YouTube" })).toBeNull();
  });

  it("names the panel Apps with no app open, and the shown app with one or many", async () => {
    withState({ apps: [], active: null });
    const first = mount();
    expect(screen.getByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Close / })).toBeNull();
    expect(screen.getByRole("button", { name: "Add app…" })).toBeTruthy();
    first.unmount();

    withState({ apps: ["x"], active: "x" });
    const second = mount();
    expect(await screen.findByRole("heading", { name: "X" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close X" })).toBeTruthy();
    second.unmount();

    withState({ apps: ["x", "youtube", "youtube-music"], active: "youtube" });
    mount();
    expect(await screen.findByRole("heading", { name: "YouTube" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Apps" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Close / })).toHaveLength(1);
  });

  it("has no add or collapse button in the header: the selection and the rail handle both", async () => {
    withState({ apps: ["x"], active: "x" });
    mount();
    await screen.findByRole("heading", { name: "X" });
    expect(screen.queryByRole("button", { name: "Add app" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Collapse app panel" })).toBeNull();
  });

  it("draws the selection over the shown app while browse is open, and returns to the app after a pick", async () => {
    tauri.invoke.mockImplementation(async (command: string, args?: { id?: string }) => {
      if (command === "app_panel_state") return { apps: ["x"], active: "x" };
      if (command === "app_panel_activate") return { apps: ["x"], active: args?.id ?? null };
      return undefined;
    });
    const view = render(<AppPanelDock open browse onClose={() => undefined} />);
    expect(await screen.findByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show X" })).toBeTruthy();
    view.rerender(<AppPanelDock open browse={false} onClose={() => undefined} />);
    expect(await screen.findByRole("heading", { name: "X" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Apps" })).toBeNull();
  });
});
