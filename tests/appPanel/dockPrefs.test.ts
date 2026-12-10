import { describe, expect, it } from "vitest";
import {
  DOCK_DEFAULT_WIDTH,
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
  clampDockWidth,
  readDockPlacement,
  readDockPrefs,
  writeDockPlacement,
  writeDockPrefs,
} from "../../src/features/app-panel/dockPrefs";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => { data[key] = value; },
  };
}

describe("clampDockWidth", () => {
  it("keeps the width inside the minimum and maximum", () => {
    expect(clampDockWidth(10, 1600)).toBe(DOCK_MIN_WIDTH);
    expect(clampDockWidth(5000, 4000)).toBe(DOCK_MAX_WIDTH);
    expect(clampDockWidth(400, 1600)).toBe(400);
  });

  it("leaves room for the workspace on a narrow window", () => {
    expect(clampDockWidth(700, 920)).toBeLessThanOrEqual(920 - 480);
    expect(clampDockWidth(700, 920)).toBeGreaterThanOrEqual(DOCK_MIN_WIDTH);
  });
});

describe("dock preferences", () => {
  it("opens at 320 px by default, the right panel width of the shell", () => {
    expect(DOCK_DEFAULT_WIDTH).toBe(320);
  });

  it("defaults to closed with the default width", () => {
    expect(readDockPrefs(memoryStorage())).toEqual({ open: false, width: DOCK_DEFAULT_WIDTH });
  });

  it("remembers open state and width, merging patches", () => {
    const storage = memoryStorage();
    writeDockPrefs({ open: true }, storage);
    writeDockPrefs({ width: 450 }, storage);
    expect(readDockPrefs(storage)).toEqual({ open: true, width: 450 });
  });

  it("ignores corrupt or out of range stored values", () => {
    expect(readDockPrefs(memoryStorage({ "yerminal.app-panel": "{nope" }))).toEqual({ open: false, width: DOCK_DEFAULT_WIDTH });
    expect(readDockPrefs(memoryStorage({ "yerminal.app-panel": JSON.stringify({ open: "yes", width: 9 }) }))).toEqual({ open: false, width: DOCK_MIN_WIDTH });
  });
});


describe("app placement preference", () => {
  it("defaults to the panel and stays out of the dock width and open state", () => {
    expect(readDockPlacement(memoryStorage())).toEqual({ mode: "panel" });
    expect(readDockPrefs(memoryStorage())).toEqual({ open: false, width: DOCK_DEFAULT_WIDTH });
  });

  it("restores the last placement, in the same stored object as the dock", () => {
    const storage = memoryStorage();
    writeDockPlacement({ mode: "split", edge: "bottom", ratio: 0.4 }, storage);
    expect(readDockPlacement(storage)).toEqual({ mode: "split", edge: "bottom", ratio: 0.4 });
    expect(JSON.parse(storage.data["yerminal.app-panel"])).toMatchObject({ placement: { mode: "split", edge: "bottom", ratio: 0.4 } });
  });

  it("keeps the placement when the dock width or open state is written, and the other way round", () => {
    const storage = memoryStorage();
    writeDockPlacement({ mode: "full" }, storage);
    writeDockPrefs({ open: true, width: 410 }, storage);
    expect(readDockPlacement(storage)).toEqual({ mode: "full" });
    writeDockPlacement({ mode: "free", rect: { x: 1, y: 2, width: 300, height: 200 } }, storage);
    expect(readDockPrefs(storage)).toEqual({ open: true, width: 410 });
  });

  it("reads stores written before the placement existed as the panel", () => {
    expect(readDockPlacement(memoryStorage({ "yerminal.app-panel": JSON.stringify({ open: true, width: 350 }) }))).toEqual({ mode: "panel" });
  });

  it("falls back to the panel for corrupt or unknown placement data, keeping the dock prefs", () => {
    const storage = memoryStorage({ "yerminal.app-panel": JSON.stringify({ open: true, width: 350, placement: { mode: "split", edge: "diagonal" } }) });
    expect(readDockPlacement(storage)).toEqual({ mode: "panel" });
    expect(readDockPrefs(storage)).toEqual({ open: true, width: 350 });
    expect(readDockPlacement(memoryStorage({ "yerminal.app-panel": "{nope" }))).toEqual({ mode: "panel" });
  });
});
