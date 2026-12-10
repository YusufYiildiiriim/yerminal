import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SIDEBAR_RAIL_PX } from "../../src/features/workspace/sidebarWidth";

const root = process.cwd();
const emberShell = readFileSync(join(root, "src", "styles", "ember-shell.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const app = readFileSync(join(root, "src", "App.tsx"), "utf8");

/** Declarations of every rule whose selector list contains `selector`, joined. */
function ruleBody(selector: string): string {
  const bodies = [...emberShell.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim()).includes(selector))
    .map((match) => match[2]);
  if (bodies.length === 0) throw new Error(`rule ${selector} not found`);
  return bodies.join(";");
}

describe("collapsed left sidebar (issue #100 review)", () => {
  it("is a 48 px rail card of its own; the collapsed Panel no longer carries it", () => {
    expect(SIDEBAR_RAIL_PX).toBe(48);
  });

  it("the Ember CSS rail width and the collapsed min-width use the same constant", () => {
    expect(ruleBody(".app-shell[data-theme] .tool-sidebar")).toMatch(new RegExp(`width:\\s*${SIDEBAR_RAIL_PX}px`));
    expect(ruleBody('.app-shell[data-theme] .tools-panel[data-autohide-collapsed="true"]')).toMatch(/min-width:\s*0/);
  });

  it("App collapses the Panel to 0 and renders the rail as its own component before the Panel group", () => {
    expect(app).toMatch(/collapsedSize={0}/);
    expect(app.indexOf("<LeftActivityRail")).toBeGreaterThan(-1);
    expect(app.indexOf("<LeftActivityRail")).toBeLessThan(app.indexOf("<PanelGroup"));
  });
});
