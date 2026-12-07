import { cleanup, fireEvent, screen } from "@testing-library/react";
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
import { resetDock, setup } from "./AppPanelDock.helpers";

describe("AppPanelDock", () => {
  beforeEach(() => {
    resetDock(tauri.invoke);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("has a titled header and no path or argument fields", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(screen.queryByText("App path")).toBeNull();
    expect(screen.queryByText("Arguments")).toBeNull();
    // Only the launcher search box is an input; there is no path or argument field.
    expect(document.querySelectorAll("input")).toHaveLength(1);
    expect(screen.getByLabelText("Search apps")).toBeTruthy();
  });

  it("renders nothing when closed", () => {
    setup({ open: false });
    expect(screen.queryByLabelText("App panel")).toBeNull();
  });

  it("collapses through the header button", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Collapse app panel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("resizes with the keyboard and remembers the width", () => {
    setup();
    const handle = screen.getByRole("separator", { name: "Resize app panel" });
    const dock = screen.getByLabelText("App panel");
    const before = parseInt(dock.style.flexBasis, 10);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(parseInt(dock.style.flexBasis, 10)).toBe(before + 16);
    expect(JSON.parse(localStorage.getItem("yerminal.app-panel") ?? "{}").width).toBe(before + 16);
  });

  it("starts with the stored width", () => {
    localStorage.setItem("yerminal.app-panel", JSON.stringify({ open: true, width: 450 }));
    setup();
    expect(screen.getByLabelText("App panel").style.flexBasis).toBe("450px");
  });
});
