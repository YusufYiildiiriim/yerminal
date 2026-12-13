import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
// Editor and explorer feature styles take their colours from the theme tokens (themes.css), never from literals.
const FILES = ["src/features/editor/editor-ember.css", "src/features/explorer/explorer-ember.css"];
const PRESETS = ["obsidian", "nordic", "foundry", "ember"] as const;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function declaredNames(css: string): Set<string> {
  return new Set([...stripComments(css).matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
}

/** Effective custom properties per preset: the shared .app-shell[data-theme] block, then the preset block (obsidian is the shared block). */
function presetTokens(): Record<string, Set<string>> {
  const themes = stripComments(readFileSync(join(root, "src/styles/themes.css"), "utf8"));
  const base = new Set<string>();
  const overrides: Record<string, Set<string>> = {};
  for (const match of themes.matchAll(/\.app-shell\[data-theme(?:="(\w+)")?\]\s*\{([^}]*)\}/g)) {
    const [, theme, body] = match;
    const names = declaredNames(body);
    if (theme) overrides[theme] = new Set([...(overrides[theme] ?? []), ...names]);
    else names.forEach((name) => base.add(name));
  }
  return Object.fromEntries(PRESETS.map((preset) => [preset, new Set([...base, ...(preset === "obsidian" ? [] : overrides[preset] ?? [])])]));
}

describe("editor and explorer styles use theme tokens", () => {
  for (const file of FILES) {
    it(`${file} has no hard-coded colour literals`, () => {
      const css = stripComments(readFileSync(join(root, file), "utf8"));
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    });
  }

  it("every var() in the editor and explorer styles has a fallback or resolves in every preset", () => {
    const presets = presetTokens();
    const typography = declaredNames(readFileSync(join(root, "src/styles/typography.css"), "utf8"));
    const unresolved = FILES.flatMap((file) => {
      const css = stripComments(readFileSync(join(root, file), "utf8"));
      return [...css.matchAll(/var\(\s*(--[\w-]+)\s*(,?)/g)]
        .filter(([, name, comma]) => !comma && !typography.has(name) && !PRESETS.every((preset) => presets[preset].has(name)))
        .map(([, name]) => `${file} ${name}`);
    });
    expect(unresolved).toEqual([]);
  });
});
