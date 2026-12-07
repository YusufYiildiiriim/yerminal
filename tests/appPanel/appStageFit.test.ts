import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fitRatio, freeCardStyle, type Box } from "../../src/features/app-panel/appPlacement";

// The stage must never be narrower than its content. jsdom has no layout, so the
// CSS contract is checked on the stylesheet text and the free card's inline box is checked as a pure value.
const root = join(__dirname, "..", "..");
const css = readFileSync(join(root, "src/features/app-panel/app-stage.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// The declarations of every rule whose selector list contains `selector` exactly (comments are stripped above).
function ruleBody(source: string, selector: string): string {
  return [...source.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim()).includes(selector))
    .map((match) => match[2])
    .join(";");
}

// Half of the stage room (the stage minus the 6 px divider), capped at the 240 px design minimum.
const HALF_ROOM_MIN = "min(240px, calc((100% - 6px) / 2))";

describe("split minimums follow the stage", () => {
  it("no split side keeps a fixed 240 px minimum that can overflow a narrow stage", () => {
    expect(css).not.toMatch(/min-width:\s*240px/);
    expect(css).not.toMatch(/min-height:\s*240px/);
  });

  it("a side split takes at most half the room for each side's minimum, so the two sides always fit", () => {
    const terminal = ruleBody(css, '.app-shell[data-theme] .terminal-workspace-view[data-app-stage="split"][data-app-edge="right"] .app-stage-terminals');
    const slot = ruleBody(css, '.app-shell[data-theme] .app-stage-slot[data-placement="split"][data-edge="right"]');
    expect(terminal).toContain(`min-width: ${HALF_ROOM_MIN}`);
    expect(slot).toContain(`min-width: ${HALF_ROOM_MIN}`);
    expect(slot).toMatch(/max-width:\s*calc\(100% - 6px - min\(240px, calc\(\(100% - 6px\) \/ 2\)\)\)/);
  });

  it("a below split uses the same rule on the height", () => {
    const terminal = ruleBody(css, '.app-shell[data-theme] .terminal-workspace-view[data-app-stage="split"][data-app-edge="bottom"] .app-stage-terminals');
    const slot = ruleBody(css, '.app-shell[data-theme] .app-stage-slot[data-placement="split"][data-edge="bottom"]');
    expect(terminal).toContain(`min-height: ${HALF_ROOM_MIN}`);
    expect(slot).toContain(`min-height: ${HALF_ROOM_MIN}`);
    expect(slot).toMatch(/max-height:\s*calc\(100% - 6px - min\(240px, calc\(\(100% - 6px\) \/ 2\)\)\)/);
  });
});

describe("free card fits the stage", () => {
  it("its minimum size never exceeds the stage", () => {
    const free = ruleBody(css, '.app-shell[data-theme] .app-stage-slot[data-placement="free"]');
    expect(free).toMatch(/min-width:\s*min\(240px, 100%\)/);
    expect(free).toMatch(/min-height:\s*min\(160px, 100%\)/);
  });

  it("the inline box is capped to the stage and moved back inside it when the stage shrinks", () => {
    expect(freeCardStyle({ x: 700, y: 450, width: 300, height: 200 })).toEqual({
      left: "clamp(0px, 700px, calc(100% - min(300px, 100%)))",
      top: "clamp(0px, 450px, calc(100% - min(200px, 100%)))",
      width: "min(300px, 100%)",
      height: "min(200px, 100%)",
    });
  });
});

describe("fitRatio: the ratio the visible split can show", () => {
  it("caps the app share at the room less the terminal area's minimum", () => {
    // Room 573 (579 less the divider): the terminal keeps 240 px, so the app takes at most 333 / 573.
    const stage579: Box = { x: 0, y: 0, width: 579, height: 600 };
    expect(fitRatio(0.8, stage579, "right")).toBeCloseTo(333 / 573, 5);
    expect(fitRatio(0.5, stage579, "right")).toBe(0.5);
  });

  it("keeps the ratio when both sides fit their minimums, and pins a stage too narrow to split past half", () => {
    const wide: Box = { x: 0, y: 0, width: 1000, height: 600 };
    expect(fitRatio(0.3, wide, "left")).toBe(0.3);
    const narrow: Box = { x: 0, y: 0, width: 400, height: 300 };
    expect(fitRatio(0.8, narrow, "right")).toBeCloseTo(0.5, 5);
  });
});
