import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { acceptIcon, loadRealAppIcon, resetRealAppIcons, useRealAppIcons } from "../../src/features/app-panel/realAppIcons";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const iconCalls = () => tauri.invoke.mock.calls.filter(([command]) => command === "app_panel_app_icon");

describe("real app icons", () => {
  beforeEach(() => {
    resetRealAppIcons();
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("accepts only a non-empty PNG data URL", () => {
    expect(acceptIcon(PNG)).toBe(PNG);
    expect(acceptIcon("data:image/png;base64,")).toBeNull();
    expect(acceptIcon("data:image/svg+xml;base64,AAAA")).toBeNull();
    expect(acceptIcon(null)).toBeNull();
    expect(acceptIcon(42)).toBeNull();
  });

  it("asks the backend once per app in a session", async () => {
    tauri.invoke.mockResolvedValue(PNG);
    expect(await loadRealAppIcon("yt")).toBe(PNG);
    expect(await loadRealAppIcon("yt")).toBe(PNG);
    expect(iconCalls()).toEqual([["app_panel_app_icon", { id: "yt" }]]);
  });

  it("an app without an icon, or a failed read, falls back and is not asked again", async () => {
    tauri.invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("gone"));
    expect(await loadRealAppIcon("a")).toBeNull();
    expect(await loadRealAppIcon("b")).toBeNull();
    expect(await loadRealAppIcon("a")).toBeNull();
    expect(iconCalls()).toHaveLength(2);
  });

  it("reads the open apps' icons after the wait and keeps the found ones", async () => {
    vi.useFakeTimers();
    tauri.invoke.mockImplementation(async (_command: string, args: { id: string }) => (args.id === "yt" ? PNG : null));
    const { result } = renderHook(() => useRealAppIcons(["yt", "x"], 1500));
    expect(result.current).toEqual({});
    await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
    expect(iconCalls()).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current).toEqual({ yt: PNG });
    expect(iconCalls()).toHaveLength(2);
  });

  it("starts from the icons already read and does not ask again", async () => {
    tauri.invoke.mockResolvedValue(PNG);
    await loadRealAppIcon("yt");
    vi.useFakeTimers();
    const { result } = renderHook(() => useRealAppIcons(["yt"], 0));
    expect(result.current).toEqual({ yt: PNG });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(iconCalls()).toHaveLength(1);
  });

  it("does nothing outside the desktop app", async () => {
    vi.useFakeTimers();
    tauri.isTauri.mockReturnValue(false);
    const { result } = renderHook(() => useRealAppIcons(["yt"], 0));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(result.current).toEqual({});
    expect(iconCalls()).toHaveLength(0);
  });
});
