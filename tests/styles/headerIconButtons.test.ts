import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, THEMES, themeTokens, SURFACES } from "./contrastTokens";

const srcDir = join(process.cwd(), "src");

function listCss(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listCss(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

const css = listCss(srcDir)
  .map((file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))
  .join("\n");

/** Declarations of every rule whose selector list contains `selector` (whitespace-normalised), joined. */
function ruleBody(selector: string): string {
  const bodies = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim().replace(/\s+/g, " ")).includes(selector))
    .map((match) => match[2]);
  if (bodies.length === 0) throw new Error(`rule ${selector} not found`);
  return bodies.join(";");
}

const PANE_ICON = ".app-shell[data-theme] .pane-icon-button";
const PANE_ICON_SVG = ".app-shell[data-theme] .pane-icon-button svg";
const PANE_HEADER = ".app-shell[data-theme] .terminal-pane-frame.tiled-pane .terminal-pane-header";
const PANE_ICON_FOCUS = ".app-shell[data-theme] .pane-icon-button:focus-visible";

describe("pane header icon buttons: size and colour", () => {
  it("defines a 32 px icon hit size as a shared token", () => {
    const typography = readFileSync(join(srcDir, "styles", "typography.css"), "utf8");
    expect(typography).toMatch(/--hit-icon:\s*32px/);
  });

  it("uses the same hit-size token for the pane header icon buttons", () => {
    const body = ruleBody(PANE_ICON);
    expect(body).toMatch(/width:\s*var\(--hit-icon\)/);
    expect(body).toMatch(/height:\s*var\(--hit-icon\)/);
    expect(body).not.toMatch(/(?<![\w-])(?:width|height):\s*\d+px/);
    expect(body).toMatch(/flex:\s*none/);
  });

  it("draws the pane header glyph at 16 px", () => {
    expect(ruleBody(PANE_ICON_SVG)).toMatch(/width:\s*16px/);
  });

  it("keeps the 36 px pane header tall enough for the 32 px button", () => {
    const height = Number(ruleBody(PANE_HEADER).match(/(?<![\w-])height:\s*(\d+)px/)?.[1] ?? 0);
    expect(height).toBeGreaterThanOrEqual(32);
  });
});

describe("pane header icon buttons: colour and focus", () => {
  it("gives the pane header icon buttons the primary colour and visible focus", () => {
    expect(ruleBody(PANE_ICON)).toMatch(/color:\s*var\(--theme-text\)/);
    expect(ruleBody(PANE_ICON_FOCUS)).toMatch(/outline:\s*(?:1|2)px solid var\(--theme-accent\)/);
  });
});

describe("icon button colour contrast", () => {
  const tokens = themeTokens();
  for (const theme of THEMES) {
    it(`icon colour reaches 3:1 on every ${theme} surface`, () => {
      const icon = tokens[theme]["--theme-text"];
      const worst = Math.min(...SURFACES.map((surface) => contrast(icon, tokens[theme][surface])));
      expect(worst, `${theme} --theme-text ${icon}`).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("terminals sidebar activity button: label and tooltip", () => {
  it("gives the resource usage button an aria-label and a title", () => {
    const source = readFileSync(join(srcDir, "features", "terminal", "TerminalsSidebar.tsx"), "utf8");
    const start = source.indexOf('<button className={`ts-usage');
    const button = source.slice(start, source.indexOf("</button>", start));
    expect(button).toMatch(/aria-label=["{]/);
    expect(button).toMatch(/title=["{]/);
  });
});
