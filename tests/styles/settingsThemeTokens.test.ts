import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every preset must render the Settings and version notes surfaces. A var() is safe when its token is defined
 *  for every preset (or globally in typography.css), or when its fallback is token-based (no hex literal). */
const root = process.cwd();
const PRESETS = ["obsidian", "nordic", "foundry", "ember"] as const;
const CSS_FILES = ["src/features/settings/settings.css", "src/features/releaseNotes/releaseNotes.css"];

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function declaredNames(body: string): string[] {
  return [...body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]);
}

/** Tokens declared by the shared `.app-shell[data-theme]` block and by the block of one preset. */
function presetTokens(theme: string): Set<string> {
  const css = stripComments(readFileSync(join(root, "src/styles/themes.css"), "utf8"));
  const names = new Set<string>();
  for (const match of css.matchAll(/\.app-shell\[data-theme(?:="(\w+)")?\]\s*\{([^}]*)\}/g)) {
    const [, blockTheme, body] = match;
    if (blockTheme && blockTheme !== theme) continue;
    for (const name of declaredNames(body)) names.add(name);
  }
  return names;
}

function globalTokens(): Set<string> {
  const css = stripComments(readFileSync(join(root, "src/styles/typography.css"), "utf8"));
  return new Set(declaredNames(css));
}

/** Each var(--name, fallback) call, with balanced parentheses; nested calls are returned too. */
export function varCalls(css: string): { name: string; fallback?: string }[] {
  const calls: { name: string; fallback?: string }[] = [];
  let index = css.indexOf("var(");
  while (index !== -1) {
    let depth = 1;
    let end = index + 4;
    while (end < css.length && depth > 0) {
      if (css[end] === "(") depth++;
      else if (css[end] === ")") depth--;
      end++;
    }
    const inner = css.slice(index + 4, end - 1);
    let comma = -1;
    let level = 0;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "(") level++;
      else if (inner[i] === ")") level--;
      else if (inner[i] === "," && level === 0) { comma = i; break; }
    }
    calls.push({ name: (comma < 0 ? inner : inner.slice(0, comma)).trim(), fallback: comma < 0 ? undefined : inner.slice(comma + 1).trim() });
    index = css.indexOf("var(", index + 4);
  }
  return calls;
}

/** Problems for one stylesheet: undefined tokens without a token-based, hex-free fallback. */
export function themeProblems(css: string, label: string, defined: (name: string) => boolean): string[] {
  return varCalls(stripComments(css)).flatMap(({ name, fallback }) => {
    if (defined(name)) return [];
    if (fallback === undefined) return [`${label} ${name} has no fallback`];
    if (/#[0-9a-f]{3,8}\b/i.test(fallback)) return [`${label} ${name} falls back to a hex colour: ${fallback}`];
    if (!fallback.includes("var(")) return [`${label} ${name} fallback is not token-based: ${fallback}`];
    return [];
  });
}

describe("Settings and version notes colours on every preset", () => {
  const shared = globalTokens();
  const perPreset = Object.fromEntries(PRESETS.map((theme) => [theme, presetTokens(theme)]));
  const definedEverywhere = (name: string) => shared.has(name) || PRESETS.every((theme) => perPreset[theme].has(name));

  for (const file of CSS_FILES) {
    it(`${file} uses only tokens defined for every preset, or token-based fallbacks`, () => {
      const css = readFileSync(join(root, file), "utf8");
      expect(themeProblems(css, file, definedEverywhere)).toEqual([]);
    });
  }

  it("flags a hex fallback for a token that some preset lacks", () => {
    expect(themeProblems(".a { color: var(--theme-hover, #2F2921); }", "x", definedEverywhere)).toHaveLength(1);
    expect(themeProblems(".a { color: var(--theme-hover, var(--theme-text)); }", "x", definedEverywhere)).toEqual([]);
  });
});
