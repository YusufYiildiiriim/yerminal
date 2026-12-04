import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The contribution list is a static import set; Vite cannot bundle a dynamic path list.
const source = readFileSync(resolve(process.cwd(), "src/features/editor/monacoContributions.ts"), "utf8");

describe("Monaco contribution subset", () => {
  it("keeps the editor, find, folding and diff contributions the app relies on", () => {
    for (const contribution of ["folding/browser/folding", "find/register", "diffEditor.contribution", "multicursor/browser/multicursor", "hover/browser/hoverContribution"]) {
      expect(source).toContain(contribution);
    }
  });

  it("does not load contributions the app never exposes", () => {
    for (const contribution of ["codelens", "colorPicker", "gpu/browser/gpuActions", "inlayHints", "inlineCompletions", "semanticTokens", "inspectTokens", "iPadShowKeyboard", "toggleHighContrast"]) {
      expect(source).not.toContain(contribution);
    }
  });
});
