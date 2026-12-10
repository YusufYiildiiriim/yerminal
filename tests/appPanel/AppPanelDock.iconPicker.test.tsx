import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { readAppIcons, writeAppIcon } from "../../src/features/app-panel/appIcons";
import { resetDock } from "./AppPanelDock.helpers";

/** The dock the way App wires it: icon choices kept in local storage, the selection toggled from outside. */
function Dock({ browse = false }: { browse?: boolean }) {
  const [icons, setIcons] = useState(() => readAppIcons());
  const [open, setOpen] = useState(browse);
  return <AppPanelDock open onClose={vi.fn()} browse={open} onBrowseChange={setOpen} appIcons={icons} onAppIconChange={(id, iconId) => setIcons(writeAppIcon(id, iconId))} />;
}

describe("AppPanelDock icon picker", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
    tauri.invoke.mockImplementation(async (command: string) =>
      command === "app_panel_state" ? { apps: ["youtube-music", "x"], active: "youtube-music" } : undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens from the shown app's header title on right-click and keeps the choice", async () => {
    render(<Dock />);
    const title = await screen.findByRole("button", { name: "YouTube Music" });
    fireEvent.contextMenu(title);
    const picker = screen.getByRole("menu", { name: "Icon for YouTube Music" });
    fireEvent.click(within(picker).getByRole("menuitemradio", { name: "Music" }));

    expect(screen.queryByRole("menu")).toBeNull();
    expect(readAppIcons()).toEqual({ "youtube-music": "music" });
    expect(title.querySelector(".app-panel-current-icon svg")).not.toBeNull();
  });

  it("opens from an open app row in the selection on right-click", async () => {
    render(<Dock browse />);
    const row = await screen.findByRole("button", { name: "Show X" });
    fireEvent.contextMenu(row);
    const picker = screen.getByRole("menu", { name: "Icon for X" });
    fireEvent.click(within(picker).getByRole("menuitemradio", { name: "Chat" }));

    expect(readAppIcons()).toEqual({ x: "chat" });
    expect(row.querySelector(".app-panel-row-mark svg")).not.toBeNull();
  });

  it("leaves the browser menu alone when no icon can be stored", async () => {
    render(<AppPanelDock open onClose={vi.fn()} browse />);
    const row = await screen.findByRole("button", { name: "Show X" });
    expect(fireEvent.contextMenu(row)).toBe(true);
    expect(screen.queryByRole("menu", { name: /^Icon for/ })).toBeNull();
  });
});
