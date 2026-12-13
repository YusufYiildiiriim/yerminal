import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const fontsDir = join(root, "src", "assets", "fonts");
const typography = readFileSync(join(root, "src", "styles", "typography.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Bundled families for the default theme: display (headings), text (UI), code (mono). */
const FAMILIES: Record<string, { weights: number[]; file: string }> = {
  "Wix Madefor Display": { weights: [500, 600, 700], file: "wix-madefor-display" },
  "Instrument Sans": { weights: [400, 500, 600], file: "instrument-sans" },
  "Red Hat Mono": { weights: [400, 500], file: "red-hat-mono" },
};

describe("bundled fonts", () => {
  it("ships latin and latin-ext woff2 files for every weight, so Turkish letters render", () => {
    for (const [, { weights, file }] of Object.entries(FAMILIES)) {
      for (const weight of weights) {
        for (const subset of ["latin", "latin-ext"]) {
          const name = `${file}-${subset}-${weight}-normal.woff2`;
          expect(existsSync(join(fontsDir, name)), name).toBe(true);
        }
      }
    }
  });

  it("keeps the SIL Open Font License text next to the files", () => {
    const license = join(fontsDir, "OFL.txt");
    expect(existsSync(license)).toBe(true);
    expect(readFileSync(license, "utf8")).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/);
  });

  it("wires every family and weight in typography.css with local files only", () => {
    for (const [family, { weights, file }] of Object.entries(FAMILIES)) {
      for (const weight of weights) {
        const pattern = new RegExp(`font-family:\\s*'?"?${family}'?"?;\\s*font-style:\\s*normal;\\s*font-display:\\s*swap;\\s*font-weight:\\s*${weight};\\s*src:\\s*url\\(\\.\\./assets/fonts/${file}-latin-${weight}-normal\\.woff2\\)`);
        expect(typography, `${family} ${weight}`).toMatch(pattern);
      }
    }
    expect(typography).not.toMatch(/https?:\/\//);
  });

  it("declares the display, text and code tokens once each", () => {
    expect(typography.match(/--font-display\s*:\s*"Wix Madefor Display"/g)).toHaveLength(1);
    expect(typography.match(/--font-text\s*:\s*"Instrument Sans"/g)).toHaveLength(1);
    expect(typography.match(/--font-code\s*:\s*"Red Hat Mono"/g)).toHaveLength(1);
  });
});
