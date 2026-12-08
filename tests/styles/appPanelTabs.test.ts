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

// One row: the active app (icon + name), add, collapse. No tab strip.
describe("app panel single row uses the Stitch chip language", () => {
  it("is one transparent row inside the card: no frame, no second strip", () => {
    const row = body(".app-panel-header");
    expect(row).toContain("background: transparent");
    expect(row).toContain("padding: 12px 12px 8px");
    expect(row).not.toMatch(/border/);
    expect(() => body(".app-panel-tabs-row")).toThrow();
  });

  it("keeps the add and collapse buttons fixed while the active app name shrinks with an ellipsis", () => {
    expect(body(".app-panel-add")).toMatch(/flex:\s*none/);
    expect(body(".app-panel-icon-button")).toMatch(/flex:\s*none/);
    expect(body(".app-panel-header h2.app-panel-current")).toMatch(/min-width:\s*0/);
    expect(body(".app-panel-current-select")).toMatch(/min-width:\s*0/);
    expect(body(".app-panel-current-name")).toMatch(/text-overflow:\s*ellipsis/);
    expect(() => body(".app-panel-tabs")).toThrow();
    expect(() => body(".app-panel-tab")).toThrow();
  });

  it("draws the active app icon as a 28 px tile with an 8 px radius", () => {
    const icon = body(".app-panel-current-icon");
    expect(icon).toMatch(/width:\s*28px/);
    expect(icon).toMatch(/height:\s*28px/);
    expect(icon).toMatch(/border-radius:\s*8px/);
    expect(icon).toContain("border: 1px solid var(--theme-border)");
  });

  it("keeps 28 px icon buttons and a 24 px close", () => {
    expect(body(".app-panel-current-close")).toMatch(/width:\s*24px/);
    expect(body(".app-panel-icon-button")).toMatch(/width:\s*28px/);
  });
});
