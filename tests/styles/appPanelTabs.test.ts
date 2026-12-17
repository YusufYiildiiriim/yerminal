import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/features/app-panel/app-panel.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function body(selector: string): string {
  const found = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(",").map((s) => s.trim().replace(/\s+/g, " ")).includes(`.app-shell[data-theme] ${selector}`))
    .map((m) => m[2]);
  if (found.length === 0) throw new Error(`rule ${selector} not found`);
  return found.join(";");
}

describe("app panel headerless mode and context menu CSS", () => {
  it("keeps the launcher header transparent with no border and no tab strip", () => {
    const row = body(".app-panel-header");
    expect(row).toContain("background: transparent");
    expect(row).toContain("padding: 12px 12px 8px");
    expect(row).not.toMatch(/border/);
    expect(() => body(".app-panel-tabs-row")).toThrow();
    expect(() => body(".app-panel-tabs")).toThrow();
    expect(() => body(".app-panel-tab")).toThrow();
  });

  it("removes legacy header current-app rules now that controls live in the right rail context menu", () => {
    expect(() => body(".app-panel-add")).toThrow();
    expect(() => body(".app-panel-header h2.app-panel-current")).toThrow();
    expect(() => body(".app-panel-current-select")).toThrow();
    expect(() => body(".app-panel-current-icon")).toThrow();
    expect(() => body(".app-panel-current-name")).toThrow();
    expect(() => body(".app-panel-current-close")).toThrow();
  });

  it("gives headerless content full card margin and styles the floating context menu", () => {
    expect(body('.app-panel-content[data-headerless="true"]')).toMatch(/margin:\s*12px/);
    const menu = body(".app-context-menu");
    expect(menu).toMatch(/position:\s*fixed/);
    expect(menu).toMatch(/background:\s*var\(--theme-raised\)/);
  });
});
