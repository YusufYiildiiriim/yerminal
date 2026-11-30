import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";

const RECT = { x: 1000, y: 112, width: 380, height: 700 };

type State = { apps: string[]; active: string | null; free?: string[] };

/** Backend double: keeps a panel state and answers the mode and tab commands like the backend does. */
function backend(initial: State, fail?: string) {
  let state = initial;
  tauri.invoke.mockImplementation(async (command: string, args?: { id?: string; free?: boolean }) => {
    if (command === "app_panel_state") return state;
    if (command === "app_panel_activate") {
      state = { ...state, active: args?.id ?? null };
      return state;
    }
    if (command === "app_panel_set_mode") {
      if (fail) throw fail;
      const others = (state.free ?? []).filter((id) => id !== args?.id);
      state = { ...state, free: args?.free ? [...others, args.id as string] : others };
      return state;
    }
    return undefined;
  });
}

describe("AppPanelDock window mode (lock to dock / free window)", () => {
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
  const modeButton = () => document.querySelector<HTMLButtonElement>(".app-panel-mode");

  it("has no mode button while no app is open", async () => {
    backend({ apps: [], active: null, free: [] });
    mount();
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_state"));
    expect(modeButton()).toBeNull();
  });

  it("shows the locked mode of the active tab next to the add button, in the dock button style", async () => {
    backend({ apps: ["x"], active: "x", free: [] });
    mount();
    const button = await screen.findByRole("button", { name: "Lock to dock" });
    expect(button.getAttribute("title")).toBe("Lock to dock");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.classList.contains("app-panel-icon-button")).toBe(true);
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.nextElementSibling?.classList.contains("app-panel-add")).toBe(true);
  });

  it("switches the active tab to a free window and back, sending the dock rect", async () => {
    backend({ apps: ["x"], active: "x", free: [] });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Lock to dock" }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_mode", { id: "x", free: true, rect: RECT }));
    const free = await screen.findByRole("button", { name: "Free window" });
    expect(free.getAttribute("title")).toBe("Free window");
    expect(free.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(free);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_mode", { id: "x", free: false, rect: RECT }));
    expect(await screen.findByRole("button", { name: "Lock to dock" })).toBeTruthy();
  });

  it("follows the active tab: each app keeps its own mode", async () => {
    backend({ apps: ["x", "youtube"], active: "youtube", free: ["x"] });
    mount();
    expect(await screen.findByRole("button", { name: "Lock to dock" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "X" }));
    expect(await screen.findByRole("button", { name: "Free window" })).toBeTruthy();
  });

  it("treats a state without mode information as locked", async () => {
    backend({ apps: ["x"], active: "x" });
    mount();
    expect(await screen.findByRole("button", { name: "Lock to dock" })).toBeTruthy();
  });

  it("shows a refused mode change in the message area and keeps the mode", async () => {
    backend({ apps: ["x"], active: "x", free: [] }, "This app is not open");
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Lock to dock" }));
    expect((await screen.findByRole("status")).textContent).toContain("This app is not open");
    expect(screen.getByRole("button", { name: "Lock to dock" })).toBeTruthy();
  });
});
