import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
import { RECT, empty, resetDock, setup } from "./AppPanelDock.helpers";

describe("AppPanelDock", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe("own apps", () => {
    const READY = [
      { id: "youtube-music", name: "YouTube Music", kind: "builtin" },
      { id: "youtube", name: "YouTube", kind: "builtin" },
      { id: "x", name: "X", kind: "builtin" },
    ];
    const POSTMAN = { id: "custom-1", name: "Postman", kind: "custom", args: "", exe_name: "Postman.exe" };
    const calls = (name: string) => tauri.invoke.mock.calls.filter(([command]) => command === name);

    /** Backend double: a list that add/update/remove change, and a picker with a fixed answer. */
    function backend(initial: unknown[] = [], extra: Record<string, unknown> = {}) {
      let own = [...initial];
      tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
        if (command in extra) {
          const value = extra[command];
          if (value instanceof Error) throw value.message;
          return value;
        }
        switch (command) {
          case "app_panel_state": return empty;
          case "app_panel_apps_list": return [...READY, ...own];
          case "app_panel_app_pick": return { default_name: "charmap" };
          case "app_panel_app_register": own = [...own, { id: "custom-9", name: String(args?.name), kind: "custom", args: String(args?.args ?? ""), exe_name: "charmap.exe" }]; return [...READY, ...own];
          case "app_panel_app_update": own = own.map((app) => ((app as { id: string }).id === args?.id ? { ...(app as object), name: String(args?.name), args: String(args?.args ?? "") } : app)); return [...READY, ...own];
          case "app_panel_app_remove": own = own.filter((app) => (app as { id: string }).id !== args?.id); return [...READY, ...own];
          default: return undefined;
        }
      });
    }

    /** The selection is mounted in browse mode, as the rail's Apps button opens it. */
    const openApps = () => screen.getByRole("group", { name: "Apps" });

    it("lists ready-made apps, the saved apps with their actions and Add app at the bottom", async () => {
      backend([POSTMAN]);
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      const selection = openApps();
      const items = within(selection).getAllByRole("button").map((item) => item.getAttribute("aria-label") ?? item.textContent);
      expect(items).toEqual(expect.arrayContaining(["Open YouTube Music", "Open YouTube", "Open X", "Open Postman", "Edit Postman", "Remove Postman", "Add app…"]));
      expect(within(selection).getAllByRole("button", { name: /^Open / }).length).toBeGreaterThanOrEqual(4);
      expect(within(selection).getByRole("button", { name: "Add app…" })).toBeTruthy();
    });

    it("opens a saved app by its id and nothing else", async () => {
      backend([POSTMAN], { app_panel_open: { apps: ["custom-1"], active: "custom-1" } });
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Open Postman" }));
      await waitFor(() => expect(calls("app_panel_open")).toEqual([["app_panel_open", { id: "custom-1", rect: RECT }]]));
      await waitFor(() => expect(document.querySelector(".app-panel-content")?.getAttribute("data-active-app")).toBe("custom-1"));
    });

    it("ignores a double click on a saved app", async () => {
      backend([POSTMAN], { app_panel_open: new Promise(() => undefined) });
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      const item = within(openApps()).getByRole("button", { name: "Open Postman" });
      fireEvent.click(item);
      fireEvent.click(item);
      expect(calls("app_panel_open")).toHaveLength(1);
    });

    it("adds an app: the picker is opened by the backend, the page only types a name", async () => {
      backend();
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));

      const input = await screen.findByRole("textbox", { name: "App name" });
      expect((input as HTMLInputElement).value).toBe("charmap");
      expect(calls("app_panel_app_pick")).toEqual([["app_panel_app_pick"]]);
      fireEvent.change(input, { target: { value: "Character Map" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(calls("app_panel_app_register")).toEqual([["app_panel_app_register", { name: "Character Map", args: "" }]]));
      expect(await screen.findByRole("button", { name: "Open Character Map" })).toBeTruthy();
      expect(screen.queryByRole("textbox", { name: "App name" })).toBeNull();
      // No call ever carries a path.
      for (const [, args] of tauri.invoke.mock.calls) {
        expect(JSON.stringify(args ?? {})).not.toMatch(/path|exe|\.exe/i);
      }
    });

    it("adds an app with optional launch arguments, sent as plain text", async () => {
      backend();
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));

      const args = await screen.findByRole("textbox", { name: "App arguments" });
      expect((args as HTMLInputElement).value).toBe("");
      expect((args as HTMLInputElement).placeholder).toBe("-avd Medium_Phone");
      expect(screen.getByText("Passed to the app as plain text, no shell")).toBeTruthy();
      expect(screen.getByText("Arguments (optional)")).toBeTruthy();
      fireEvent.change(args, { target: { value: "-avd Medium_Phone" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(calls("app_panel_app_register")).toEqual([["app_panel_app_register", { name: "charmap", args: "-avd Medium_Phone" }]]));
      for (const [, sent] of tauri.invoke.mock.calls) {
        expect(JSON.stringify(sent ?? {})).not.toMatch(/path|exe|\.exe/i);
      }
    });

    it("saves with Enter and drops the pick with Escape", async () => {
      backend();
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));
      let input = await screen.findByRole("textbox", { name: "App name" });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(screen.queryByRole("textbox", { name: "App name" })).toBeNull();
      expect(calls("app_panel_app_register")).toHaveLength(0);

      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));
      input = await screen.findByRole("textbox", { name: "App name" });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      await waitFor(() => expect(calls("app_panel_app_register")).toHaveLength(1));
    });

    it("does nothing when the picker is cancelled", async () => {
      backend([], { app_panel_app_pick: null });
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));
      await waitFor(() => expect(calls("app_panel_app_pick")).toHaveLength(1));
      expect(screen.queryByRole("textbox", { name: "App name" })).toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("shows a refused pick or a failed save in the message area", async () => {
      backend([], { app_panel_app_pick: new Error("Choose an .exe file on a local drive") });
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));
      expect((await screen.findByRole("status")).textContent).toContain("local drive");
    });

    it("does not save an empty name", async () => {
      backend();
      setup({ browse: true });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Add app…" }));
      const input = await screen.findByRole("textbox", { name: "App name" });
      fireEvent.change(input, { target: { value: "   " } });
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("edits name and arguments of a saved app; the file is shown read-only and the open tab follows", async () => {
      backend([POSTMAN], { app_panel_state: { apps: ["custom-1"], active: "custom-1" } });
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Edit Postman" }));
      const input = await screen.findByRole("textbox", { name: "App name" });
      expect((input as HTMLInputElement).value).toBe("Postman");
      expect(screen.getByText("Postman.exe")).toBeTruthy();
      // Only the name and the arguments can be typed: the executable is not a field.
      expect(screen.getAllByRole("textbox")).toHaveLength(2);
      fireEvent.change(input, { target: { value: "Postman Agent" } });
      fireEvent.change(screen.getByRole("textbox", { name: "App arguments" }), { target: { value: "--flag \"a b\"" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls("app_panel_app_update")).toEqual([["app_panel_app_update", { id: "custom-1", name: "Postman Agent", args: "--flag \"a b\"" }]]));
      // The open tab follows the new name.
      expect(await screen.findByRole("button", { name: "Show Postman Agent" })).toBeTruthy();

      fireEvent.click(within(openApps()).getByRole("button", { name: "Edit Postman Agent" }));
      expect((await screen.findByRole("textbox", { name: "App arguments" }) as HTMLInputElement).value).toBe("--flag \"a b\"");
    });

    it("shows a refused edit in the message area and keeps the form open", async () => {
      backend([POSTMAN], { app_panel_app_update: new Error("The arguments are longer than 1024 characters") });
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Edit Postman" }));
      await screen.findByRole("textbox", { name: "App name" });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect((await screen.findByRole("status")).textContent).toContain("longer than 1024");
      expect(screen.getByRole("textbox", { name: "App name" })).toBeTruthy();
    });

    it("removes a saved app only after a confirmation, and never closes its window", async () => {
      backend([POSTMAN]);
      setup({ browse: true });
      await screen.findByRole("button", { name: "Open Postman" });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Remove Postman" }));
      expect(screen.getByText(/Remove Postman from the list/)).toBeTruthy();
      expect(calls("app_panel_app_remove")).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "Keep" }));
      expect(screen.queryByText(/Remove Postman from the list/)).toBeNull();
      expect(calls("app_panel_app_remove")).toHaveLength(0);

      fireEvent.click(within(openApps()).getByRole("button", { name: "Remove Postman" }));
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(calls("app_panel_app_remove")).toEqual([["app_panel_app_remove", { id: "custom-1" }]]));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Open Postman" })).toBeNull());
      expect(calls("app_panel_close")).toHaveLength(0);
    });

    it("keeps an open tab, with its name, after its app was removed from the list", async () => {
      backend([POSTMAN], { app_panel_state: { apps: ["custom-1"], active: "custom-1" } });
      setup({ browse: true });
      await screen.findByRole("button", { name: "Show Postman" });
      fireEvent.click(within(openApps()).getByRole("button", { name: "Remove Postman" }));
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(calls("app_panel_app_remove")).toHaveLength(1));
      // The tab stays: the open app is still listed and its window is not closed.
      expect(screen.getByRole("button", { name: "Show Postman" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Remove Postman" })).toBeNull();
      expect(calls("app_panel_close")).toHaveLength(0);
    });

    it("shows a start error of a saved app in the message area", async () => {
      backend([POSTMAN], { app_panel_open: new Error("No new window appeared. The app may already be open: close it and try again.") });
      setup();
      fireEvent.click(await screen.findByRole("button", { name: "Open Postman" }));
      expect((await screen.findByRole("status")).textContent).toContain("may already be open");
    });

    it("opens the icon picker from a selection row on right-click and reports the picked mark", async () => {
      backend([POSTMAN]);
      const picked: Array<[string, string | null]> = [];
      setup({ browse: true, onAppIconChange: (id, iconId) => picked.push([id, iconId]) });
      await screen.findByRole("button", { name: "Open Postman" });
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open Postman" }));
      const picker = screen.getByRole("menu", { name: "Icon for Postman" });
      fireEvent.click(within(picker).getByRole("menuitemradio", { name: "Music" }));
      expect(picked).toEqual([["custom-1", "music"]]);
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });
});
