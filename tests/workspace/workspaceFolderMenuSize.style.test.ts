import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src", "features", "workspace", "workspace-folder-menu.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The last declaration of `property` across the rules whose selector list contains `selector`. */
function lastValue(selector: string, property: string): string | undefined {
  const values = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim().replace(/\s+/g, " ")).includes(selector))
    .flatMap((match) => [...match[2].matchAll(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`, "g"))].map((value) => value[1].trim()));
  return values.at(-1);
}

describe("workspace menu size", () => {
  it("keeps one width and sizes to its content so no blank space is left", () => {
    expect(lastValue(".app-shell[data-theme] .wfm-menu", "width")).toBe("320px");
    expect(lastValue(".app-shell[data-theme] .wfm-menu", "height")).toBeUndefined();
    expect(lastValue(".app-shell[data-theme] .wfm-workspace-list", "height")).toBeUndefined();
  });

  it("lets the folder list shrink with the window and keeps the folder count from shrinking", () => {
    expect(lastValue(".app-shell[data-theme] .wfm-folder-list", "flex")).toBe("0 1 auto");
    expect(lastValue(".app-shell[data-theme] .wfm-selector-side", "flex")).toBe("none");
  });
});
