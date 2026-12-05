import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  focusHandlers: [] as Array<(event: { payload: boolean }) => void>,
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    tauri.listeners.set(name, handler);
    return () => tauri.listeners.delete(name);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: async (handler: (event: { payload: boolean }) => void) => {
      tauri.focusHandlers.push(handler);
      return () => {};
    },
  }),
}));

import { useGitStatusRefresh } from "../../src/features/git/useGitStatusRefresh";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  tauri.listeners.clear();
  tauri.focusHandlers.length = 0;
  setVisibility("visible");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility("visible");
});

describe("useGitStatusRefresh visibility", () => {
  it("does not read status for watcher events while hidden, and reads once on resume", async () => {
    const read = vi.fn(async () => "status");
    renderHook(() => useGitStatusRefresh<string>({
      repoPath: "C:/repo",
      read,
      apply: vi.fn(),
      fail: vi.fn(),
      onHeadChanged: vi.fn(),
    }));
    await advance(0);
    expect(tauri.listeners.has("workspace-fs-changed")).toBe(true);

    setVisibility("hidden");
    read.mockClear();
    act(() => {
      tauri.listeners.get("workspace-fs-changed")?.({ payload: ["C:/repo/src/a.ts", "C:/repo/src/b.ts"] });
    });
    await advance(5_000);
    expect(read).not.toHaveBeenCalled();

    setVisibility("visible");
    await advance(1_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("ignores window focus while hidden and reads once when visible again", async () => {
    const read = vi.fn(async () => "status");
    renderHook(() => useGitStatusRefresh<string>({
      repoPath: "C:/repo",
      read,
      apply: vi.fn(),
      fail: vi.fn(),
      onHeadChanged: vi.fn(),
    }));
    await advance(0);
    expect(tauri.focusHandlers.length).toBe(1);

    setVisibility("hidden");
    read.mockClear();
    act(() => {
      for (const handler of tauri.focusHandlers) handler({ payload: true });
    });
    await advance(5_000);
    expect(read).not.toHaveBeenCalled();

    setVisibility("visible");
    await advance(1_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
