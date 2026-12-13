import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Resize handles must stay inside the free card box so a card clamped to the stage edge cannot make the stage scroll (issue #108).
const css = readFileSync(join(__dirname, "..", "..", "src/features/app-panel/app-stage.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const handleRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => /app-stage-resize-(n|s|e|w|ne|nw|se|sw)\b/.test(m[1]));

describe("free card resize handles", () => {
  it("has handle rules", () => {
    expect(handleRules.length).toBeGreaterThan(0);
  });

  it("no handle is offset outside the card box", () => {
    for (const [, selector, body] of handleRules) {
      expect(body, selector).not.toMatch(/(top|right|bottom|left):\s*-\d/);
    }
  });
});

// The native window covers .app-stage-content exactly, so a handle that lies over it is unreachable while the window is shown.
// The free card therefore keeps a padding gutter and every handle sits in that gutter (no overlap with the header or the content).
function declarations(selectorPart: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!selector.split(",").some((part) => part.trim().endsWith(selectorPart))) continue;
    for (const declaration of body.split(";")) {
      const [name, ...value] = declaration.split(":");
      if (name.trim()) result[name.trim()] = value.join(":").trim();
    }
  }
  return result;
}
const px = (value: string | undefined): number => (value && /^-?\d+(\.\d+)?px$/.test(value) ? parseFloat(value) : value === "0" ? 0 : NaN);

describe("free card handle gutter", () => {
  const gutter = px(declarations('.app-stage-slot[data-placement="free"]').padding);

  it("the free card pads its content by a gutter for the handles", () => {
    expect(gutter).toBeGreaterThanOrEqual(6);
  });

  it("edge handles are as thick as the gutter at most and sit on the card edge", () => {
    expect(px(declarations(".app-stage-resize-n").height)).toBeLessThanOrEqual(gutter);
    expect(px(declarations(".app-stage-resize-s").height)).toBeLessThanOrEqual(gutter);
    expect(px(declarations(".app-stage-resize-e").width)).toBeLessThanOrEqual(gutter);
    expect(px(declarations(".app-stage-resize-w").width)).toBeLessThanOrEqual(gutter);
  });

  it("corner handles fit inside the gutter corner", () => {
    const corner = declarations(".app-stage-resize-se");
    expect(px(corner.width)).toBeLessThanOrEqual(gutter);
    expect(px(corner.height)).toBeLessThanOrEqual(gutter);
  });

  it("edge handles stop at the corner handles", () => {
    expect(px(declarations(".app-stage-resize-n").left)).toBeGreaterThanOrEqual(gutter);
    expect(px(declarations(".app-stage-resize-e").top)).toBeGreaterThanOrEqual(gutter);
  });
});
