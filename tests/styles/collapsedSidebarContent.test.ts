import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Issue #108: the collapsed sidebar must hide its content in every theme. shell-ux.css sets display:flex on the same
// element; the collapsed rule has to win by specificity, not by load order.
const stylesDir = join(process.cwd(), "src", "styles");
const css = readdirSync(stylesDir)
  .filter((name) => name.endsWith(".css"))
  .map((name) => readFileSync(join(stylesDir, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))
  .join("\n");

const COLLAPSED = '.app-shell[data-theme] .tools-panel[data-autohide-collapsed="true"] .workspace-sidebar-content';

/** Rules as [selector, declarations]. Nested at-rules are read through their inner blocks. */
function rules(): Array<[string, string]> {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => [match[1].trim(), match[2]]);
}

// Counts class, attribute and pseudo-class parts only. The sidebar rules here use no element or id selectors.
function specificity(selector: string): number {
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) ?? []).length;
  return classes;
}

describe("collapsed sidebar content (issue #108)", () => {
  it("hides the content with a selector that applies to every theme preset", () => {
    const hiding = rules().filter(([selector, body]) => selector === COLLAPSED && /display:\s*none/.test(body));
    expect(hiding).toHaveLength(1);
  });

  it("is more specific than every other rule that sets display on the sidebar content", () => {
    expect(rules().some(([selector, body]) => selector === COLLAPSED && /display:\s*none/.test(body))).toBe(true);
    const collapsedScore = specificity(COLLAPSED);
    const competitors = rules().filter(([selector, body]) => selector !== COLLAPSED && selector.includes("workspace-sidebar-content") && /display\s*:/.test(body));
    expect(competitors.length).toBeGreaterThan(0);
    for (const [selector] of competitors) {
      expect(specificity(selector), selector).toBeLessThan(collapsedScore);
    }
  });
});
