import { describe, expect, it } from "vitest";
import { TREE_ROW_HEIGHT, visibleRowRange } from "../../src/features/explorer/treeWindow";

describe("visibleRowRange", () => {
  it("uses a fixed row height that matches the explorer row CSS", () => {
    expect(TREE_ROW_HEIGHT).toBe(27);
  });

  it("covers the viewport from the top plus overscan", () => {
    expect(visibleRowRange({ rowCount: 1000, rowHeight: 27, scrollTop: 0, viewportHeight: 270, overscan: 2 })).toEqual({ start: 0, end: 12 });
  });

  it("follows the scroll position", () => {
    expect(visibleRowRange({ rowCount: 1000, rowHeight: 27, scrollTop: 2700, viewportHeight: 270, overscan: 2 })).toEqual({ start: 98, end: 112 });
  });

  it("clamps to the row count at both ends", () => {
    expect(visibleRowRange({ rowCount: 5, rowHeight: 27, scrollTop: 0, viewportHeight: 500, overscan: 2 })).toEqual({ start: 0, end: 5 });
    expect(visibleRowRange({ rowCount: 100, rowHeight: 27, scrollTop: 100000, viewportHeight: 270, overscan: 2 })).toEqual({ start: 100, end: 100 });
    expect(visibleRowRange({ rowCount: 0, rowHeight: 27, scrollTop: 0, viewportHeight: 270, overscan: 2 })).toEqual({ start: 0, end: 0 });
  });

  it("renders a leading block before the viewport is measured", () => {
    expect(visibleRowRange({ rowCount: 1000, rowHeight: 27, scrollTop: 0, viewportHeight: 0, overscan: 2 })).toEqual({ start: 0, end: 40 });
    expect(visibleRowRange({ rowCount: 10, rowHeight: 27, scrollTop: 0, viewportHeight: 0, overscan: 2 })).toEqual({ start: 0, end: 10 });
  });
});
