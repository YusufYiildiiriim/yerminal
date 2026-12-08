import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const read = (file: string) => readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const themes = read("src/styles/themes.css");
const typography = read("src/styles/typography.css");
const cssFiles = ["src/features/app-panel/app-stage.css", "src/features/app-panel/app-panel.css"].map((file) => ({ file, css: read(file) }));

// Each rule block in a stylesheet: its selector and the custom properties it defines. Comments are stripped first.
function blocks(source: string) {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    defines: new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1])),
  }));
}

const all = blocks(themes);
// Presets are the data-theme blocks; the generic .app-shell[data-theme] block applies to every preset.
const presets = all.filter((block) => /data-theme="[^"]+"/.test(block.selector));
const base = new Set(all.filter((block) => block.selector === ".app-shell[data-theme]").flatMap((block) => [...block.defines]));
// Global tokens (font and size scale) are defined on :root in typography.css and reach every preset.
const globalTokens = new Set(blocks(typography).flatMap((block) => [...block.defines]));

// --app-hue is set inline per app by AppPanelDock (hueOf), so it has no theme definition.
// Returns every var(...) call with its full argument text, allowing nested parentheses.
function varCalls(css: string) {
  const calls: { name: string; fallback: string | null }[] = [];
  let index = css.indexOf("var(");
  while (index !== -1) {
    let depth = 0;
    let end = index + 3;
    for (; end < css.length; end++) {
      if (css[end] === "(") depth++;
      else if (css[end] === ")") { depth--; if (depth === 0) break; }
    }
    const inner = css.slice(index + 4, end);
    const comma = inner.indexOf(",");
    calls.push({ name: (comma === -1 ? inner : inner.slice(0, comma)).trim(), fallback: comma === -1 ? null : inner.slice(comma + 1).trim() });
    index = css.indexOf("var(", index + 4);
  }
  return calls;
}

describe("stylesheet parser", () => {
  it("finds the base and preset blocks, so the checks below are not vacuous", () => {
    expect(base.size).toBeGreaterThan(10);
    expect(presets.length).toBeGreaterThanOrEqual(2);
    expect(globalTokens.has("--font-code")).toBe(true);
  });
});

describe("app panel and stage CSS, restyle contracts", () => {
  for (const { file, css } of cssFiles) {
    it(`${file} uses no hex literals`, () => {
      expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    });

    it(`${file}: every fallback is built from a token`, () => {
      const bad = varCalls(css).filter((call) => call.fallback !== null && !/var\(--/.test(call.fallback)).map((call) => call.name);
      expect(bad).toEqual([]);
    });

    it(`${file}: every bare token resolves in the base, every preset, or the global scale`, () => {
      const missing = varCalls(css)
        .filter((call) => call.fallback === null)
        .filter((call) => call.name !== "--app-hue" && !globalTokens.has(call.name) && !(base.has(call.name) || presets.every((preset) => preset.defines.has(call.name))))
        .map((call) => call.name);
      expect([...new Set(missing)]).toEqual([]);
    });

    if (file.endsWith("app-stage.css")) it(`${file}: the stage slot and the divider are styled under the shell scope`, () => {
      expect(css).toMatch(/\.app-shell\[data-theme\] \.app-stage-slot/);
      expect(css).toMatch(/\.app-shell\[data-theme\] \.app-stage-divider/);
      expect(css).toMatch(/\.app-shell\[data-theme\] \.app-drop-zone\[data-active="true"\]/);
    });
  }
});

// Restyle (issue #106): the Apps panel follows the approved references.
const panelCss = read("src/features/app-panel/app-panel.css");
const stageCss = read("src/features/app-panel/app-stage.css");

// The declarations of one rule whose selector list contains `selector` (comments are stripped above).
function ruleBody(css: string, selector: string): string {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim()).includes(selector))
    .map((match) => match[2])
    .join(";");
}

describe("Apps panel restyle", () => {
  it("menu section labels use the muted small type, the menu is 260 px wide like the reference", () => {
    const label = ruleBody(panelCss, ".app-shell[data-theme] .app-panel-menu-label");
    expect(label).toMatch(/color:\s*var\(--text-muted\)/);
    expect(label).toMatch(/font-size:\s*var\(--fs-xs\)/);
    expect(ruleBody(panelCss, ".app-shell[data-theme] .app-panel-menu")).toMatch(/min-width:\s*260px/);
    // The menu floats over the hosted app: a see-through fill lets the app show through it.
    expect(ruleBody(panelCss, ".app-shell[data-theme] .app-panel-menu")).toMatch(/background:\s*var\(--theme-raised\)/);
  });

  it("the Apps title uses the 15 px line of the reference", () => {
    expect(ruleBody(panelCss, ".app-shell[data-theme] .app-panel-header h2")).toMatch(/font-size:\s*var\(--fs-lg\)/);
  });

  it("the free card does not clip its corner handles", () => {
    expect(ruleBody(stageCss, '.app-shell[data-theme] .app-stage-slot[data-placement="free"]')).toMatch(/overflow:\s*visible/);
  });
});

describe("terminal area spacing in the stage", () => {
  it("the terminal wrapper inherits the usage strip gap, so the 6 px spacing survives the wrapper", () => {
    expect(ruleBody(stageCss, ".app-shell[data-theme] .app-stage-terminals")).toMatch(/gap:\s*inherit/);
  });

  it("the split view has no gap of its own: the divider already spaces the two sides", () => {
    expect(ruleBody(stageCss, '.app-shell[data-theme] .terminal-workspace-view[data-app-stage="split"][data-app-edge="right"]')).toMatch(/gap:\s*0/);
  });
});
