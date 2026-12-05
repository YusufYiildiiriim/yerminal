import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = join(process.cwd(), "src");

function listFiles(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listFiles(path, ext);
    return name.endsWith(ext) ? [path] : [];
  });
}

const css = listFiles(srcDir, ".css")
  .map((file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))
  .join("\n");

/** Declarations of every rule whose selector list contains `selector` (whitespace-normalised), joined. */
function ruleBody(selector: string): string {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim().replace(/\s+/g, " ")).includes(selector))
    .map((match) => match[2])
    .join(";");
}

const row = ".app-shell[data-theme] .workspace-root-row";
const select = `${row} > .workspace-folder-select`;
const toggle = `${row} .workspace-tree-toggle`;
const remove = `${row} .workspace-folder-remove`;

// Chevron, name and × share one first line: the select pads the top by 4 px and centres nothing vertically,
// so the chevron and × sit at that same top offset and use the name line height.
describe("explorer root row: chevron, name and remove share the first line", () => {
  it("top-aligns the folder select so the name line starts at its padding", () => {
    expect(ruleBody(select)).toMatch(/align-items:\s*flex-start/);
  });

  it("gives the chevron the name line height and the same top offset as the select padding", () => {
    const body = ruleBody(toggle);
    expect(body).toMatch(/height:\s*calc\(var\(--fs-md\)\s*\*\s*1\.3\)/);
    expect(body).toMatch(/margin-top:\s*4px/);
  });

  it("gives the remove button the same line height and top offset as the chevron", () => {
    const body = ruleBody(remove);
    expect(body).toMatch(/height:\s*calc\(var\(--fs-md\)\s*\*\s*1\.3\)/);
    expect(body).toMatch(/margin-top:\s*4px/);
  });
});
