import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { themeTokens } from "./contrastTokens";

const root = process.cwd();
const emberShell = readFileSync(join(root, "src", "styles", "ember-shell.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// Design values for the default theme (issue #100). Compared case-insensitively.
const EMBER: Record<string, string> = {
  "--theme-background": "#120D07",
  "--theme-surface": "#201B13",
  "--theme-raised": "#241F17",
  "--theme-hover": "#2F2921",
  "--theme-selected": "#3A342B",
  "--theme-border": "#504535",
  "--theme-text": "#ECE1D4",
  "--theme-muted": "#D4C4B0",
  "--theme-accent": "#FFC665",
  "--theme-on-accent": "#432C00",
  "--theme-secondary": "#E5A93C",
  "--theme-success": "#22C55E",
  "--theme-error": "#FFB4AB",
  "--theme-editor": "#120D07",
  "--theme-terminal": "#120D07",
};

describe("ember theme tokens", () => {
  it("uses the approved palette", () => {
    const tokens = themeTokens().ember;
    for (const [name, value] of Object.entries(EMBER)) {
      expect(tokens[name], name).toBeDefined();
      expect(tokens[name].toUpperCase(), name).toBe(value);
    }
  });

  it("is flat: the ember shell rules disable shadows and gradients", () => {
    expect(emberShell).not.toMatch(/gradient\(/);
    expect(emberShell).toMatch(/\.app-shell\[data-theme="ember"\][^{]*\{[^}]*box-shadow:\s*none\s*!important/);
  });
});

describe("ember focus indicators", () => {
  it("keeps a visible accent focus ring on inputs and textareas, which box-shadow would otherwise remove", () => {
    const body = [...emberShell.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((match) => match[1].includes("textarea") && match[1].includes(":focus"))
      .map((match) => match[2])
      .join(";");
    expect(body).toMatch(/outline:[^;]*var\(--theme-accent\)/);
  });
});
