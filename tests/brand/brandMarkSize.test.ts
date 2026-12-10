import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Dialog-wide `.settings-dialog svg` / `.release-notes-dialog svg` icon rules (specificity 0,1,1)
// shrink a bare `.x-mark` (0,1,0) to 14-16px and stroke the glyph. The mark rules must be scoped.
const cases = [
  { file: "src/features/settings/settings.css", scope: ".settings-dialog", mark: ".settings-app-mark", size: "56px" },
  { file: "src/features/releaseNotes/releaseNotes.css", scope: ".release-notes-dialog", mark: ".release-notes-mark", size: "40px" },
];

describe("BrandMark sizing rules", () => {
  for (const { file, scope, mark, size } of cases) {
    it(`${mark} outranks the ${scope} svg rule and keeps its size`, () => {
      const css = readFileSync(file, "utf8");
      const rule = css.split("\n").find((line) => line.startsWith(`${scope} ${mark} {`));
      expect(rule, `scoped ${mark} rule`).toBeDefined();
      expect(rule).toContain(`width: ${size}`);
      expect(rule).toContain(`height: ${size}`);
      expect(rule).toContain("flex: none");
      expect(rule).toContain("stroke: none");
      expect(css).not.toMatch(new RegExp(`^\\${mark} \\{`, "m"));
    });
  }
});
