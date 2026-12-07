import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = join(process.cwd(), "src");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const read = (relative: string) => stripComments(readFileSync(join(srcDir, relative), "utf8"));

/** Files this change adds or restyles: every var() in them must resolve in every theme preset, or carry a fallback. */
const CHANGED_CSS = [
  "features/git/git-sections.css",
  "features/git/merge-conflicts.css",
  "features/git/git-graph.css",
  "features/git/publish-remote-dialog.css",
];

/** The text inside each var(--name, …) after its comma, up to the parenthesis that closes that var(). */
function fallbacksOf(css: string): string[] {
  const found: string[] = [];
  for (const match of css.matchAll(/var\(\s*--[\w-]+\s*,/g)) {
    let depth = 1;
    const start = (match.index ?? 0) + match[0].length;
    let index = start;
    while (index < css.length && depth > 0) {
      if (css[index] === "(") depth += 1;
      if (css[index] === ")") depth -= 1;
      index += 1;
    }
    found.push(css.slice(start, index - 1).trim());
  }
  return found;
}

describe("git section styles use token fallbacks, never literal colours", () => {
  for (const file of CHANGED_CSS) {
    it(`${file} has no hex literal`, () => {
      expect(read(file).match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    });

    it(`${file} gives every fallback a token`, () => {
      const untokenised = fallbacksOf(read(file)).filter((fallback) => !fallback.includes("var(--"));
      expect(untokenised).toEqual([]);
    });
  }
});

const themes = read("styles/themes.css");
/** Each preset's own block. The base block (`.app-shell[data-theme]`) applies to all presets, the others override it. */
const PRESET_BLOCKS: Record<string, RegExp> = {
  obsidian: /\.app-shell\[data-theme\]\s*\{([^}]*)\}/,
  nordic: /\.app-shell\[data-theme="nordic"\]\s*\{([^}]*)\}/,
  foundry: /\.app-shell\[data-theme="foundry"\]\s*\{([^}]*)\}/,
  ember: /\.app-shell\[data-theme="ember"\]\s*\{([^}]*)\}/,
};

function declared(css: string): Set<string> {
  return new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
}

function listCss(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listCss(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

// Tokens declared outside the preset blocks (global :root values such as spacing and type sizes).
const themeBlocks = Object.values(PRESET_BLOCKS).map((pattern) => themes.match(pattern)?.[1] ?? "");
const globalTokens = new Set<string>();
for (const file of listCss(srcDir)) {
  const css = stripComments(readFileSync(file, "utf8"));
  const source = file.endsWith(join("styles", "themes.css"))
    ? themeBlocks.reduce((rest, block) => rest.replace(block, ""), css)
    : css;
  for (const name of declared(source)) globalTokens.add(name);
}

/** Tokens a preset resolves: globals, the base block, and that preset's own block. */
function resolvedFor(preset: string): Set<string> {
  const names = new Set(globalTokens);
  for (const name of declared(themes.match(PRESET_BLOCKS.obsidian)?.[1] ?? "")) names.add(name);
  if (preset !== "obsidian") for (const name of declared(themes.match(PRESET_BLOCKS[preset])?.[1] ?? "")) names.add(name);
  return names;
}

describe("git section styles resolve in every theme preset", () => {
  for (const preset of Object.keys(PRESET_BLOCKS)) {
    it(`uses only tokens that ${preset} defines, or fallbacks`, () => {
      const resolved = resolvedFor(preset);
      const missing: string[] = [];
      for (const file of CHANGED_CSS) {
        for (const match of read(file).matchAll(/var\(\s*(--[\w-]+)\s*(,?)/g)) {
          const [, name, comma] = match;
          // A var() with a fallback still works in a preset that lacks the token, so only bare uses must resolve.
          if (comma === "," || resolved.has(name)) continue;
          missing.push(`${file}: ${name}`);
        }
      }
      expect(missing).toEqual([]);
    });
  }
});
