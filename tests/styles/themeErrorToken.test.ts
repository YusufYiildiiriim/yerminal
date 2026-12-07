import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** `--theme-error` must resolve in the shared base block, so presets without their own value (obsidian, nordic,
 *  foundry) get a real red instead of the amber fallback used by `var(--theme-error, var(--text-amber))`. */
const css = readFileSync(join(process.cwd(), "src", "styles", "themes.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function baseBlock(): string {
  const match = css.match(/\.app-shell\[data-theme\]\s*\{([^}]*)\}/);
  return match ? match[1] : "";
}

describe("theme error token", () => {
  it("is declared in the base .app-shell[data-theme] block", () => {
    expect(baseBlock()).toMatch(/--theme-error\s*:\s*#[0-9a-fA-F]{6}\b/);
  });

  it("is a red suited to dark themes, not the amber used by the fallback", () => {
    const value = baseBlock().match(/--theme-error\s*:\s*(#[0-9a-fA-F]{6})\b/)?.[1] ?? "";
    const r = parseInt(value.slice(1, 3), 16);
    const g = parseInt(value.slice(3, 5), 16);
    const b = parseInt(value.slice(5, 7), 16);
    expect(r).toBeGreaterThan(g + 80);
    expect(r).toBeGreaterThan(b + 80);
  });
});
