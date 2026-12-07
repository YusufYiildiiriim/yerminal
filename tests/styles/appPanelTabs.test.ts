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

// One row: title, tabs, add, collapse. The tabs are 28 px chips with an 8 px radius; the active one is filled and bordered.
describe("app panel single row uses the Stitch chip language", () => {
  it("is one transparent row inside the card: no frame, no second strip", () => {
    const row = body(".app-panel-header");
    expect(row).toContain("background: transparent");
    expect(row).toContain("padding: 12px 12px 8px");
    expect(row).not.toMatch(/border/);
    expect(() => body(".app-panel-tabs-row")).toThrow();
  });

  it("keeps the title, the add button and the collapse button fixed while the tabs take the space", () => {
    expect(body(".app-panel-header h2")).toMatch(/flex:\s*none/);
    expect(body(".app-panel-add")).toMatch(/flex:\s*none/);
    expect(body(".app-panel-icon-button")).toMatch(/flex:\s*none/);
    const tabs = body(".app-panel-tabs");
    expect(tabs).toMatch(/flex:\s*1 1 auto/);
    expect(tabs).toMatch(/min-width:\s*0/);
    expect(tabs).toMatch(/overflow-x:\s*auto/);
  });

  it("sizes every tab to its content (no min-width gap, active included), caps long names with an ellipsis, then scrolls on a thin 3 px bar", () => {
    const tab = body(".app-panel-tab");
    expect(tab).toMatch(/flex:\s*0 0 auto/);
    expect(tab).not.toMatch(/min-width:\s*[1-9]/);
    expect(tab).toMatch(/max-width:\s*200px/);
    expect(body('.app-panel-tab[data-active="true"]')).not.toMatch(/min-width/);
    expect(body(".app-panel-tab-select")).toMatch(/text-overflow:\s*ellipsis/);
    expect(body(".app-panel-tab-select")).toMatch(/min-width:\s*0/);
    expect(body(".app-panel-tabs")).toMatch(/scrollbar-width:\s*thin/);
    expect(body(".app-panel-tabs::-webkit-scrollbar")).toMatch(/height:\s*3px/);
  });

  it("draws tabs as 28 px chips with an 8 px radius and fills the active one", () => {
    const tab = body(".app-panel-tab");
    expect(tab).toMatch(/height:\s*28px/);
    expect(tab).toMatch(/border-radius:\s*8px/);
    expect(tab).toContain("border: 1px solid transparent");
    const active = body('.app-panel-tab[data-active="true"]');
    expect(active).toContain("border-color: var(--theme-border)");
    expect(active).toContain("var(--theme-accent)");
  });

  it("keeps 28 px icon buttons and a 24 px tab close", () => {
    expect(body(".app-panel-tab-close")).toMatch(/width:\s*24px/);
    expect(body(".app-panel-icon-button")).toMatch(/width:\s*28px/);
  });
});
