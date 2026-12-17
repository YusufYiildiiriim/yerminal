import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sectionsCss = readFileSync(join(process.cwd(), "src", "features", "git", "git-sections.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const appCss = readFileSync(join(process.cwd(), "src", "styles", "app.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Declarations of the rule whose selector list contains `selector` in the given stylesheet. */
function ruleBody(selector: string, source = sectionsCss): string {
  const bodies = [...source.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim().replace(/\s+/g, " ")).includes(selector))
    .map((match) => match[2]);
  if (bodies.length === 0) throw new Error(`rule ${selector} not found`);
  return bodies.join(";");
}

describe("Git Changes segment styles", () => {
  it("draws the Changes | Outgoing | History segment with a bottom rule and a selected tab in the selection tone", () => {
    expect(ruleBody(".git-section-tabs")).toMatch(/border-bottom:\s*1px solid var\(--theme-border\)/);
    expect(ruleBody(".git-section-tab.is-selected")).toMatch(/background:\s*var\(--theme-selected,/);
    expect(ruleBody(".git-section-tab")).toMatch(/border-radius:\s*8px/);
  });

  it("never clips a segment label: each tab keeps its width, stays on one line and has no ellipsis", () => {
    const tab = ruleBody(".git-section-tab");
    expect(tab).toMatch(/flex:\s*1\s+0\s+auto/);
    expect(tab).toMatch(/white-space:\s*nowrap/);
    expect(tab).not.toMatch(/text-overflow:\s*ellipsis/);
    expect(tab).not.toMatch(/overflow:\s*hidden/);
  });

  it("uses the full row width: the segment has no side margin and no clipping box, and the tabs use compact padding", () => {
    const segment = ruleBody(".git-section-tabs");
    expect(segment).toMatch(/margin:\s*0\s*;/);
    expect(segment).not.toMatch(/margin:[^;]*var\(--space-3\)/);
    expect(segment).not.toMatch(/overflow:\s*hidden/);
    expect(ruleBody(".git-section-tab")).toMatch(/padding:\s*4px\s+6px/);
  });

  it("gives Changes, Outgoing and History one fixed height that scrolls inside, and centres the empty message", () => {
    const panel = ruleBody(".git-section-panel");
    expect(panel).toMatch(/(^|;)\s*height:\s*\d+px/);
    expect(panel).toMatch(/overflow-y:\s*auto/);
    expect(ruleBody(".git-section-empty")).toMatch(/place-items:\s*center/);
  });
  it("uses flex sizing with min-height: 0 on .tool-view so the changes list fills remaining height and scrolls", () => {
    const toolView = ruleBody(".tool-view", appCss);
    expect(toolView).toMatch(/flex:\s*1\s+1\s+auto/);
    expect(toolView).toMatch(/min-height:\s*0/);
    expect(toolView).not.toMatch(/height:\s*100%/);
  });
});

describe("Diff header counts", () => {
  it("tints additions with the success colour and removals with the error colour", () => {
    expect(ruleBody(".diff-view-stat.added")).toMatch(/color:\s*var\(--text-green\)/);
    expect(ruleBody(".diff-view-stat.removed")).toMatch(/color:\s*var\(--theme-error,/);
  });
});
