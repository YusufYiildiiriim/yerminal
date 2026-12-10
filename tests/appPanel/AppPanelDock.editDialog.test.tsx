import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

import { BLOCKING_OVERLAY_SELECTOR } from "../../src/features/app-panel/dockPrefs";
import { empty, resetDock, setup } from "./AppPanelDock.helpers";

describe("AppPanelDock edit dialog", () => {
  const POSTMAN = { id: "custom-1", name: "Postman", kind: "custom", args: "", exe_name: "Postman.exe" };
  const calls = (name: string) => tauri.invoke.mock.calls.filter(([command]) => command === name);

  beforeEach(() => {
    resetDock(tauri.invoke);
    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "app_panel_state") return empty;
      if (command === "app_panel_apps_list") return [POSTMAN];
      if (command === "app_panel_app_update") return [{ ...POSTMAN, name: String(args?.name) }];
      return undefined;
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  const openEdit = async () => {
    setup({ browse: true });
    await screen.findByRole("button", { name: "Open Postman" });
    const edit = screen.getByRole("button", { name: "Edit Postman" });
    fireEvent.click(edit);
    return { edit, dialog: await screen.findByRole("dialog", { name: "Edit app" }) };
  };

  it("opens the form as a modal dialog that the native-window overlay check sees, with focus in the name field", async () => {
    const { dialog } = await openEdit();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.matches(BLOCKING_OVERLAY_SELECTOR)).toBe(true);
    expect(dialog.closest(".app-panel")).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "App name" }));
  });

  it("closes on Escape and on Cancel, returning focus to the Edit button", async () => {
    const { edit, dialog } = await openEdit();
    fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "App name" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(edit);
    expect(calls("app_panel_app_update")).toHaveLength(0);

    fireEvent.click(edit);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(edit);
  });

  it("saves from the dialog and closes it", async () => {
    const { dialog } = await openEdit();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "App name" }), { target: { value: "Postman Agent" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("app_panel_app_update")).toEqual([["app_panel_app_update", { id: "custom-1", name: "Postman Agent", args: "" }]]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
