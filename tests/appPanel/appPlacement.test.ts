import { describe, expect, it } from "vitest";
import {
  DIVIDER_PX,
  FREE_KEY_STEP,
  backFromFull,
  resizeFreeRect,
  DROP_EDGE_FRACTION,
  FREE_MIN_HEIGHT,
  FREE_MIN_WIDTH,
  MIN_SLOT_PX,
  MIN_TERMINAL_PX,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  clampFreeRect,
  clampRatio,
  defaultFreeRect,
  dropPlacement,
  dropZoneAt,
  effectivePlacement,
  parsePlacement,
  placementForOption,
  placementMenuOptions,
  ratioFromPointer,
  splitGeometry,
  type AppPlacement,
  type Box,
} from "../../src/features/app-panel/appPlacement";

const stage: Box = { x: 0, y: 0, width: 1000, height: 600 };

describe("drop zones", () => {
  it("maps a point near an edge of the stage to that edge", () => {
    expect(dropZoneAt({ x: 990, y: 300 }, stage)).toBe("right");
    expect(dropZoneAt({ x: 10, y: 300 }, stage)).toBe("left");
    expect(dropZoneAt({ x: 500, y: 5 }, stage)).toBe("top");
    expect(dropZoneAt({ x: 500, y: 595 }, stage)).toBe("bottom");
  });

  it("gives no zone in the middle of the stage or outside it", () => {
    expect(dropZoneAt({ x: 500, y: 300 }, stage)).toBeNull();
    expect(dropZoneAt({ x: -5, y: 300 }, stage)).toBeNull();
    expect(dropZoneAt({ x: 1001, y: 300 }, stage)).toBeNull();
  });

  it("uses the band of a quarter of the dimension, measured from the stage's own origin", () => {
    expect(DROP_EDGE_FRACTION).toBe(0.25);
    expect(dropZoneAt({ x: 240, y: 300 }, stage)).toBe("left");
    expect(dropZoneAt({ x: 260, y: 300 }, stage)).toBeNull();
    const offset: Box = { x: 100, y: 50, width: 800, height: 400 };
    expect(dropZoneAt({ x: 105, y: 300 }, offset)).toBe("left");
    expect(dropZoneAt({ x: 99, y: 300 }, offset)).toBeNull();
  });

  it("gives a corner to the edge that is nearer in relative distance", () => {
    expect(dropZoneAt({ x: 990, y: 5 }, stage)).toBe("top");
  });

  it("turns a drop zone into a split placement with the default ratio", () => {
    expect(dropPlacement({ x: 990, y: 300 }, stage)).toEqual({ mode: "split", edge: "right", ratio: SPLIT_RATIO_DEFAULT });
    expect(dropPlacement({ x: 500, y: 300 }, stage)).toBeNull();
  });
});

describe("split geometry", () => {
  it("places the app on the right and the terminal area on the left, with a divider between", () => {
    const geometry = splitGeometry(stage, "right", 0.5);
    expect(DIVIDER_PX).toBe(6);
    expect(geometry.terminal).toEqual({ x: 0, y: 0, width: 497, height: 600 });
    expect(geometry.divider).toEqual({ x: 497, y: 0, width: 6, height: 600 });
    expect(geometry.app).toEqual({ x: 503, y: 0, width: 497, height: 600 });
  });

  it("places the app on the left when the edge is left", () => {
    const geometry = splitGeometry(stage, "left", 0.5);
    expect(geometry.app).toEqual({ x: 0, y: 0, width: 497, height: 600 });
    expect(geometry.terminal).toEqual({ x: 503, y: 0, width: 497, height: 600 });
  });

  it("splits vertically for top and bottom", () => {
    const below = splitGeometry(stage, "bottom", 0.5);
    expect(below.terminal).toEqual({ x: 0, y: 0, width: 1000, height: 297 });
    expect(below.divider).toEqual({ x: 0, y: 297, width: 1000, height: 6 });
    expect(below.app).toEqual({ x: 0, y: 303, width: 1000, height: 297 });
    const above = splitGeometry(stage, "top", 0.5);
    expect(above.app).toEqual({ x: 0, y: 0, width: 1000, height: 297 });
    expect(above.terminal).toEqual({ x: 0, y: 303, width: 1000, height: 297 });
  });

  it("keeps the app and the terminal area at their minimum sizes when the ratio is extreme", () => {
    expect(MIN_SLOT_PX).toBe(240);
    expect(MIN_TERMINAL_PX).toBe(240);
    expect(splitGeometry(stage, "right", 0.05).app.width).toBe(MIN_SLOT_PX);
    expect(splitGeometry(stage, "right", 0.95).terminal.width).toBe(MIN_TERMINAL_PX);
  });

  it("splits by the ratio when the stage is too narrow for both minimums", () => {
    const narrow: Box = { x: 0, y: 0, width: 400, height: 300 };
    const geometry = splitGeometry(narrow, "right", 0.5);
    expect(geometry.app.width).toBe(197);
    expect(geometry.terminal.width).toBe(197);
  });
});

describe("split ratio", () => {
  it("clamps the ratio into the allowed range and falls back to the default for NaN", () => {
    expect(SPLIT_RATIO_MIN).toBe(0.2);
    expect(SPLIT_RATIO_MAX).toBe(0.8);
    expect(clampRatio(0.05)).toBe(SPLIT_RATIO_MIN);
    expect(clampRatio(0.95)).toBe(SPLIT_RATIO_MAX);
    expect(clampRatio(0.3)).toBe(0.3);
    expect(clampRatio(Number.NaN)).toBe(SPLIT_RATIO_DEFAULT);
  });

  it("reads the ratio back from a divider pointer position", () => {
    // Right edge: the app runs from the divider to the stage's right side.
    expect(ratioFromPointer(stage, "right", 600)).toBeCloseTo(397 / 994, 5);
    // Left edge: the app runs from the stage's left side to the divider.
    expect(ratioFromPointer(stage, "left", 300)).toBeCloseTo(297 / 994, 5);
    // Bottom edge uses the height.
    expect(ratioFromPointer(stage, "bottom", 300)).toBeCloseTo((600 - 300 - 3) / 594, 5);
  });
});

describe("free card", () => {
  it("keeps the card inside the stage", () => {
    const stage800: Box = { x: 0, y: 0, width: 800, height: 500 };
    expect(FREE_MIN_WIDTH).toBe(240);
    expect(FREE_MIN_HEIGHT).toBe(160);
    expect(clampFreeRect({ x: -50, y: -10, width: 300, height: 200 }, stage800)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
    expect(clampFreeRect({ x: 700, y: 450, width: 300, height: 200 }, stage800)).toEqual({ x: 500, y: 300, width: 300, height: 200 });
  });

  it("applies the minimum size and never exceeds a stage smaller than the minimum", () => {
    const stage800: Box = { x: 0, y: 0, width: 800, height: 500 };
    expect(clampFreeRect({ x: 0, y: 0, width: 10, height: 10 }, stage800)).toEqual({ x: 0, y: 0, width: 240, height: 160 });
    const small: Box = { x: 0, y: 0, width: 200, height: 100 };
    expect(clampFreeRect({ x: 50, y: 50, width: 300, height: 300 }, small)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it("starts at 40 percent of the stage width, half its height, in the top right corner", () => {
    expect(defaultFreeRect(stage)).toEqual({ x: 584, y: 16, width: 400, height: 300 });
  });
});

describe("restore", () => {
  it("returns the panel for missing or unknown data", () => {
    expect(parsePlacement(undefined)).toEqual({ mode: "panel" });
    expect(parsePlacement(null)).toEqual({ mode: "panel" });
    expect(parsePlacement("split")).toEqual({ mode: "panel" });
    expect(parsePlacement({ mode: "bogus" })).toEqual({ mode: "panel" });
    expect(parsePlacement({ mode: "split", edge: "diagonal", ratio: 0.5 })).toEqual({ mode: "panel" });
    expect(parsePlacement({ mode: "free", rect: { x: "a" } })).toEqual({ mode: "panel" });
  });

  it("restores a valid split, full and free placement", () => {
    expect(parsePlacement({ mode: "split", edge: "right", ratio: 0.7 })).toEqual({ mode: "split", edge: "right", ratio: 0.7 });
    expect(parsePlacement({ mode: "full" })).toEqual({ mode: "full" });
    expect(parsePlacement({ mode: "free", rect: { x: 10, y: 20, width: 300, height: 200 } })).toEqual({ mode: "free", rect: { x: 10, y: 20, width: 300, height: 200 } });
  });

  it("uses the default ratio for a split with a broken ratio, and clamps a stored ratio", () => {
    expect(parsePlacement({ mode: "split", edge: "left", ratio: "x" })).toEqual({ mode: "split", edge: "left", ratio: SPLIT_RATIO_DEFAULT });
    expect(parsePlacement({ mode: "split", edge: "left", ratio: 0.99 })).toEqual({ mode: "split", edge: "left", ratio: SPLIT_RATIO_MAX });
  });

  it("falls a stored free placement back to full while the terminal layout is tiled, and keeps the stored value", () => {
    const free: AppPlacement = { mode: "free", rect: { x: 1, y: 1, width: 300, height: 200 } };
    expect(effectivePlacement(free, "tiled")).toEqual({ mode: "full", back: free });
    expect(effectivePlacement(free, "floating")).toEqual(free);
    expect(effectivePlacement({ mode: "split", edge: "bottom", ratio: 0.5 }, "tiled")).toEqual({ mode: "split", edge: "bottom", ratio: 0.5 });
    expect(effectivePlacement({ mode: "panel" }, "floating")).toEqual({ mode: "panel" });
  });
});

describe("placement menu", () => {
  it("offers Panel, Split right, Split below, Full stage and Free, Free only in the free terminal layout", () => {
    const tiled = placementMenuOptions("tiled");
    expect(tiled.map((option) => option.id)).toEqual(["panel", "split-right", "split-bottom", "full", "free"]);
    expect(tiled.map((option) => option.label)).toEqual(["Panel", "Split right", "Split below", "Full stage", "Free"]);
    expect(tiled.find((option) => option.id === "free")?.disabled).toBe(true);
    expect(placementMenuOptions("floating").find((option) => option.id === "free")?.disabled).toBe(false);
  });

  it("maps each option to its placement", () => {
    expect(placementForOption("panel", stage)).toEqual({ mode: "panel" });
    expect(placementForOption("split-right", stage)).toEqual({ mode: "split", edge: "right", ratio: SPLIT_RATIO_DEFAULT });
    expect(placementForOption("split-bottom", stage)).toEqual({ mode: "split", edge: "bottom", ratio: SPLIT_RATIO_DEFAULT });
    expect(placementForOption("full", stage)).toEqual({ mode: "full" });
    expect(placementForOption("free", stage)).toEqual({ mode: "free", rect: defaultFreeRect(stage) });
  });
});

describe("back from the full stage", () => {
  it("returns to the split it came from, with its edge and ratio", () => {
    const split: AppPlacement = { mode: "split", edge: "bottom", ratio: 0.4 };
    expect(placementForOption("full", stage, split)).toEqual({ mode: "full", back: split });
    expect(backFromFull(placementForOption("full", stage, split), "tiled")).toEqual(split);
  });

  it("returns to the free card in the free layout, and to the split right when the layout is tiled", () => {
    const free: AppPlacement = { mode: "free", rect: { x: 1, y: 2, width: 300, height: 200 } };
    const full = placementForOption("full", stage, free);
    expect(backFromFull(full, "floating")).toEqual(free);
    expect(backFromFull(full, "tiled")).toEqual({ mode: "split", edge: "right", ratio: SPLIT_RATIO_DEFAULT });
  });

  it("returns to the panel when there was no previous placement, and keeps the first back when full is chosen again", () => {
    expect(placementForOption("full", stage, { mode: "panel" })).toEqual({ mode: "full" });
    expect(backFromFull({ mode: "full" }, "tiled")).toEqual({ mode: "panel" });
    const split: AppPlacement = { mode: "split", edge: "right", ratio: 0.6 };
    const full = placementForOption("full", stage, split);
    expect(placementForOption("full", stage, full)).toEqual(full);
  });

  it("restores the back placement from storage and drops a back that is not split or free", () => {
    expect(parsePlacement({ mode: "full", back: { mode: "split", edge: "left", ratio: 0.3 } })).toEqual({ mode: "full", back: { mode: "split", edge: "left", ratio: 0.3 } });
    expect(parsePlacement({ mode: "full", back: { mode: "full" } })).toEqual({ mode: "full" });
    expect(parsePlacement({ mode: "full", back: "x" })).toEqual({ mode: "full" });
  });
});

describe("free card resize and keys", () => {
  const big: Box = { x: 0, y: 0, width: 800, height: 500 };

  it("moves the far edge with the south-east handle and clamps at the stage edge", () => {
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "se", 50, 30, big)).toEqual({ x: 100, y: 100, width: 350, height: 230 });
    expect(resizeFreeRect({ x: 500, y: 100, width: 300, height: 200 }, "se", 900, 0, big)).toEqual({ x: 0, y: 100, width: 800, height: 200 });
  });

  it("moves the west edge: the east edge stays, and the minimum width holds", () => {
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "w", -50, 0, big)).toEqual({ x: 50, y: 100, width: 350, height: 200 });
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "w", 200, 0, big)).toEqual({ x: 160, y: 100, width: 240, height: 200 });
  });

  it("moves the north and south edges, and a corner moves both", () => {
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "n", 0, -40, big)).toEqual({ x: 100, y: 60, width: 300, height: 240 });
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "s", 0, 40, big)).toEqual({ x: 100, y: 100, width: 300, height: 240 });
    expect(resizeFreeRect({ x: 100, y: 100, width: 300, height: 200 }, "ne", 20, -20, big)).toEqual({ x: 100, y: 80, width: 320, height: 220 });
  });

  it("keys move the card by eight pixels", () => {
    expect(FREE_KEY_STEP).toBe(8);
  });
});
