import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const read = (file: string) => readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const themes = read("src/styles/themes.css");
const typography = read("src/styles/typography.css");
const css = read("src/features/workspace/workspace-ui.css");

function blocks(source: string) {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    defines: new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1])),
  }));
}

const all = blocks(themes);
const presets = all.filter((block) => /data-theme="[^"]+"/.test(block.selector));
const base = new Set(all.filter((block) => block.selector === ".app-shell[data-theme]").flatMap((block) => [...block.defines]));
const globalTokens = new Set(blocks(typography).flatMap((block) => [...block.defines]));

function varCalls(source: string) {
  const calls: { name: string; fallback: string | null }[] = [];
  let index = source.indexOf("var(");
  while (index !== -1) {
    let depth = 0;
    let end = index + 3;
    for (; end < source.length; end++) {
      if (source[end] === "(") depth++;
      else if (source[end] === ")") { depth--; if (depth === 0) break; }
    }
    const inner = source.slice(index + 4, end);
    const comma = inner.indexOf(",");
    calls.push({ name: (comma === -1 ? inner : inner.slice(0, comma)).trim(), fallback: comma === -1 ? null : inner.slice(comma + 1).trim() });
    index = source.indexOf("var(", index + 4);
  }
  return calls;
}

describe("workspace UI CSS tokens", () => {
  it("uses no hex literals", () => {
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it("builds every fallback from a token", () => {
    const bad = varCalls(css).filter((call) => call.fallback !== null && !/var\(--/.test(call.fallback)).map((call) => call.name);
    expect(bad).toEqual([]);
  });

  it("resolves every bare token in the base block, every preset, or the global scale", () => {
    expect(presets.length).toBeGreaterThanOrEqual(2);
    const missing = varCalls(css)
      .filter((call) => call.fallback === null)
      .filter((call) => !globalTokens.has(call.name) && !(base.has(call.name) || presets.every((preset) => preset.defines.has(call.name))))
      .map((call) => call.name);
    expect([...new Set(missing)]).toEqual([]);
  });
});
