import { describe, expect, it } from "vitest";
import { parseSnapshot } from "../../src/features/app-panel/snapshotImage";
import { snapshotStyle } from "../../src/features/app-panel/SnapshotView";

function payload(width: number, height: number, pixels: number[], x = 0, y = 0): ArrayBuffer {
  const bytes = new Uint8Array(16 + pixels.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  view.setInt32(8, x, true);
  view.setInt32(12, y, true);
  bytes.set(pixels, 16);
  return bytes.buffer;
}

describe("parseSnapshot", () => {
  it("reads the size and the RGBA rows the core sends", () => {
    const image = parseSnapshot(payload(2, 1, [30, 20, 10, 255, 3, 2, 1, 255]));
    expect(image).not.toBeNull();
    expect(image?.width).toBe(2);
    expect(image?.height).toBe(1);
    expect(Array.from(image?.rgba ?? [])).toEqual([30, 20, 10, 255, 3, 2, 1, 255]);
  });

  it("keeps the pixels in the received buffer instead of copying them", () => {
    const raw = payload(1, 1, [1, 2, 3, 255]);
    const image = parseSnapshot(raw);
    expect(image?.rgba.buffer).toBe(raw);
    expect(image?.rgba.byteOffset).toBe(16);
  });

  it("reads where the window's visible part sits inside the dock box", () => {
    const image = parseSnapshot(payload(1, 1, [1, 2, 3, 255], 120, -4));
    expect(image?.x).toBe(120);
    expect(image?.y).toBe(-4);
  });

  it("accepts typed arrays and plain number arrays too", () => {
    const raw = new Uint8Array(payload(1, 1, [1, 2, 3, 255]));
    expect(parseSnapshot(raw)?.rgba[0]).toBe(1);
    expect(parseSnapshot(Array.from(raw))?.rgba[0]).toBe(1);
  });

  it("rejects anything that is not a whole frame", () => {
    expect(parseSnapshot(undefined)).toBeNull();
    expect(parseSnapshot(new ArrayBuffer(4))).toBeNull();
    expect(parseSnapshot(new ArrayBuffer(12))).toBeNull();
    expect(parseSnapshot(payload(2, 2, [1, 2, 3, 255]))).toBeNull();
    expect(parseSnapshot(payload(0, 0, []))).toBeNull();
  });
});

describe("snapshotStyle", () => {
  it("puts the frame exactly over the window's rectangle in CSS pixels, not stretched", () => {
    const image = parseSnapshot(payload(1, 1, [1, 2, 3, 255], 150, 60));
    expect(image).not.toBeNull();
    const sized = { ...image!, width: 600, height: 900 };
    expect(snapshotStyle(sized, 1.5)).toEqual({
      left: "100px",
      top: "40px",
      width: "400px",
      height: "600px",
    });
    expect(snapshotStyle(sized, 0)).toEqual({
      left: "150px",
      top: "60px",
      width: "600px",
      height: "900px",
    });
  });
});
