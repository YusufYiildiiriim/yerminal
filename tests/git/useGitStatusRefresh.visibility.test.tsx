import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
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
  getCurrentWindow: () => ({ onFocusChanged: async () => () => {} }),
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
});
