import { describe, expect, it } from "vitest";
import {
  DESIGN_PRESETS,
  MAX_SIZE,
  MAX_ZOOM,
  MIN_SIZE,
  MIN_ZOOM,
  clampZoom,
  dragKindOf,
  fitZoom,
  presetOf,
  resizedSize,
  wheelZoom,
} from "../../src/features/design/designViewport";

describe("design viewport helpers (#183)", () => {
  it("offers Fill plus phone, tablet and desktop sizes in CSS pixels", () => {
    expect(DESIGN_PRESETS.map((p) => p.id)).toEqual(["fill", "phone", "tablet", "desktop"]);
    expect(presetOf(null)).toBe("fill");
    expect(presetOf({ w: 390, h: 844 })).toBe("phone");
    expect(presetOf({ w: 391, h: 844 })).toBe("custom");
  });

  it("keeps the zoom inside its limits", () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("zooms in on a wheel up and out on a wheel down, in steps", () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100)).toBeLessThan(1);
    expect(wheelZoom(MAX_ZOOM, -100)).toBe(MAX_ZOOM);
    expect(wheelZoom(1, 0)).toBe(1);
  });

  it("fits the target into the stage, enlarging a small one too", () => {
    expect(fitZoom({ w: 400, h: 400 }, { w: 800, h: 400 })).toBe(0.5);
    expect(fitZoom({ w: 800, h: 800 }, { w: 200, h: 400 })).toBe(2);
    expect(fitZoom({ w: 0, h: 400 }, { w: 200, h: 400 })).toBe(1);
  });

  it("resizes by the pointer distance at the current zoom, per edge, within limits", () => {
    const start = { w: 400, h: 300 };
    expect(resizedSize(start, { x: 50, y: 20 }, 1, "corner")).toEqual({ w: 450, h: 320 });
    expect(resizedSize(start, { x: 50, y: 20 }, 2, "corner")).toEqual({ w: 425, h: 310 });
    expect(resizedSize(start, { x: 50, y: 20 }, 1, "right")).toEqual({ w: 450, h: 300 });
    expect(resizedSize(start, { x: 50, y: 20 }, 1, "bottom")).toEqual({ w: 400, h: 320 });
    expect(resizedSize(start, { x: -9999, y: -9999 }, 1, "corner")).toEqual({ w: MIN_SIZE.w, h: MIN_SIZE.h });
    expect(resizedSize(start, { x: 99999, y: 99999 }, 1, "corner")).toEqual({ w: MAX_SIZE, h: MAX_SIZE });
  });

  it("moves with Space+left or a middle-button drag and resizes with Space+right drag; Alt is left to the OS, plain drags mark", () => {
    expect(dragKindOf({ button: 0 }, true)).toBe("pan");
    expect(dragKindOf({ button: 1 }, false)).toBe("pan");
    expect(dragKindOf({ button: 2 }, true)).toBe("resize");
    expect(dragKindOf({ button: 0 }, false)).toBeNull();
    expect(dragKindOf({ button: 2 }, false)).toBeNull();
    expect(dragKindOf({ button: 0, altKey: true } as { button: number }, false)).toBeNull();
  });
});
