import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The Settings segmented control (theme, interface size) must keep every option on one line inside the control. */
const css = readFileSync(join(process.cwd(), "src/features/settings/settings.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Declarations of every rule whose selector list contains `selector` (whitespace-normalised), joined. */
function ruleBody(selector: string): string {
  const bodies = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim().replace(/\s+/g, " ")).includes(selector))
    .map((match) => match[2]);
  if (bodies.length === 0) throw new Error(`rule ${selector} not found`);
  return bodies.join(";");
}

describe("settings segmented control: all options on one line", () => {
  it("lays the options out as shrinking columns in a single row, not a fixed three-column grid", () => {
    const body = ruleBody(".settings-seg");
    expect(body).toMatch(/grid-auto-flow:\s*column/);
    expect(body).not.toMatch(/repeat\(3/);
  });

  it("does not pin the control to a fixed pixel width that cannot hold four options", () => {
    expect(ruleBody(".settings-seg")).not.toMatch(/(?<![\w-])width:\s*\d+px/);
  });

  it("keeps each option's label on one line and truncates it instead of wrapping", () => {
    const body = ruleBody(".settings-seg button");
    expect(body).toMatch(/white-space:\s*nowrap/);
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("lets the row that holds the control shrink, so labels truncate instead of overflowing the row", () => {
    // The parent is content-sized (flex: none) by default; only the row holding a segmented control may shrink.
    const scoped = css.match(/\.settings-row-control:has\(> \.settings-seg\)\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(scoped).toMatch(/flex:\s*0 1 auto/);
    expect(scoped).toMatch(/min-width:\s*0/);
    expect(scoped).not.toMatch(/flex:\s*none/);
  });
});
