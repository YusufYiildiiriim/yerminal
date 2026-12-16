import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { settle } from "./AppPanelDock.helpers";

const RECT = { x: 1000, y: 112, width: 380, height: 700 };

type State = { apps: string[]; active: string | null; free?: string[] };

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

describe("AppPanelDock window mode (free window on/off in context menu)", () => {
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

  it("ignores a context menu request when no app is open", async () => {
    backend({ apps: [], active: null, free: [] });
    const view = mount();
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_state"));
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows Free window as unchecked in the context menu for a locked app", async () => {
    backend({ apps: ["x"], active: "x", free: [] });
    const view = mount();
    await settle();
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);

    const menu = await screen.findByRole("menu", { name: "X" });
    const item = within(menu).getByRole("menuitemcheckbox", { name: /Free window/ });
    expect(item.getAttribute("aria-checked")).toBe("false");
  });

  it("switches the app to a free window and back, sending the dock rect", async () => {
    backend({ apps: ["x"], active: "x", free: [] });
    const view = mount();
    await settle();

    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);
    fireEvent.click(within(await screen.findByRole("menu", { name: "X" })).getByRole("menuitemcheckbox", { name: /Free window/ }));
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_mode", { id: "x", free: true, rect: RECT }));

    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 2 }} />);
    const freeItem = within(await screen.findByRole("menu", { name: "X" })).getByRole("menuitemcheckbox", { name: /Free window/ });
    expect(freeItem.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(freeItem);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_mode", { id: "x", free: false, rect: RECT }));
  });

  it("reads each open app's own mode independently in its context menu", async () => {
    backend({ apps: ["x", "youtube"], active: "youtube", free: ["x"] });
    const view = mount();
    await settle();

    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "youtube", top: 100, left: 900, seq: 1 }} />);
    expect(within(await screen.findByRole("menu", { name: "YouTube" })).getByRole("menuitemcheckbox", { name: /Free window/ }).getAttribute("aria-checked")).toBe("false");

    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 140, left: 900, seq: 2 }} />);
    expect(within(await screen.findByRole("menu", { name: "X" })).getByRole("menuitemcheckbox", { name: /Free window/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("treats a state without mode information as locked", async () => {
    backend({ apps: ["x"], active: "x" });
    const view = mount();
    await settle();
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);
    expect(within(await screen.findByRole("menu", { name: "X" })).getByRole("menuitemcheckbox", { name: /Free window/ }).getAttribute("aria-checked")).toBe("false");
  });

  it("shows a refused mode change in the message area and keeps the mode", async () => {
    backend({ apps: ["x"], active: "x", free: [] }, "This app is not open");
    const view = mount();
    await settle();
    view.rerender(<AppPanelDock open onClose={() => undefined} contextMenuRequest={{ id: "x", top: 100, left: 900, seq: 1 }} />);
    fireEvent.click(within(await screen.findByRole("menu", { name: "X" })).getByRole("menuitemcheckbox", { name: /Free window/ }));
    expect((await screen.findByRole("status")).textContent).toContain("This app is not open");
  });
});
