import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, fitScale, imageMimeType, isImagePath, stepZoom } from "../../src/features/editor/imageFiles";

describe("image detection", () => {
  it("recognizes the supported extensions regardless of case", () => {
    for (const path of ["a.png", "b.JPG", "c.Jpeg", "d.gif", "e.WEBP", "dir\\f.svg", "/x/g.ico"]) {
      expect(isImagePath(path), path).toBe(true);
    }
    expect(imageMimeType("logo.SVG")).toBe("image/svg+xml");
  });

  it("rejects other files", () => {
    for (const path of ["a.ts", "png", "a.png.txt", "dir.png/readme", "a.bmp", "a.constructor"]) {
      expect(isImagePath(path), path).toBe(false);
    }
  });
});

describe("zoom", () => {
  it("fits large images and never enlarges small ones", () => {
    expect(fitScale(2000, 1000, 500, 500)).toBe(0.25);
    expect(fitScale(16, 16, 500, 500)).toBe(1);
    expect(fitScale(100, 100, 0, 0)).toBe(1);
  });

  it("steps within the limits", () => {
    expect(stepZoom(1, "in")).toBe(1.25);
    expect(stepZoom(1.25, "out")).toBe(1);
    expect(stepZoom(MAX_ZOOM, "in")).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, "out")).toBe(MIN_ZOOM);
  });

  it("does not jump from a fitted scale below the minimum", () => {
    expect(stepZoom(0.01, "out")).toBe(0.01);
    expect(stepZoom(0.01, "in")).toBeCloseTo(0.0125);
  });
});
