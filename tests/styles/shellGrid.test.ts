import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src", "styles", "ember-shell.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Declarations of every rule whose selector list contains `selector` (whitespace-normalised), joined. */
function ruleBody(selector: string): string {
  const bodies = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((match) => match[1].split(",").map((part) => part.trim()).includes(selector))
    .map((match) => match[2]);
  if (bodies.length === 0) throw new Error(`rule ${selector} not found`);
  return bodies.join(";");
}

describe("shell grid (Stitch shell)", () => {
  it("uses 8 px outer padding and gaps, with the title bar as a 40 px card", () => {
    expect(ruleBody(".app-shell[data-theme]")).toMatch(/--shell-gutter:\s*8px/);
    expect(ruleBody(".app-shell[data-theme]")).toMatch(/--shell-radius:\s*8px/);
    expect(ruleBody(".app-shell[data-theme]")).toMatch(/--titlebar-height:\s*40px/);
    expect(ruleBody(".app-shell[data-theme] .shell-body")).toMatch(/padding:\s*var\(--shell-gutter\)/);
    expect(ruleBody(".app-shell[data-theme] .shell-body")).toMatch(/gap:\s*var\(--shell-gutter\)/);
    const titlebar = ruleBody(".app-shell[data-theme] .titlebar");
    expect(titlebar).toMatch(/height:\s*var\(--titlebar-height\)/);
    expect(titlebar).toMatch(/border-radius:\s*var\(--shell-radius\)/);
  });

  it("makes the rails 48 px wide with 8 px corners and the sidebar and app dock 12 px cards", () => {
    expect(ruleBody(".app-shell[data-theme]")).toMatch(/--card-radius:\s*12px/);
    expect(ruleBody(".app-shell[data-theme] .tool-sidebar")).toMatch(/width:\s*48px/);
    expect(ruleBody(".app-shell[data-theme] .right-rail")).toMatch(/width:\s*48px/);
    expect(ruleBody(".app-shell[data-theme] .tools-panel")).toMatch(/border-radius:\s*var\(--card-radius\)/);
    expect(ruleBody(".app-shell[data-theme] .app-panel")).toMatch(/border-radius:\s*var\(--card-radius\)/);
    expect(ruleBody(".app-shell[data-theme] .right-rail")).toMatch(/border-radius:\s*var\(--shell-radius\)/);
    expect(ruleBody(".app-shell[data-theme] .left-rail")).toMatch(/border-radius:\s*var\(--shell-radius\)/);
  });

  it("draws 36 px rail buttons with the active state in the selected token and accent", () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)];
    const base = rules.find((match) => /^\.app-shell\[data-theme\] :is\(\.tool-sidebar-item, [^)]*\.right-rail-button\)$/.test(match[1].trim().replace(/\s+/g, " ")));
    expect(base?.[2]).toMatch(/width:\s*36px/);
    expect(base?.[2]).toMatch(/height:\s*36px/);
    const active = rules.find((match) => match[1].includes('.right-rail-button[aria-pressed="true"]'));
    expect(active?.[2]).toMatch(/background:\s*var\(--theme-selected\)/);
    expect(active?.[2]).toMatch(/color:\s*var\(--theme-accent\)/);
  });
});

describe("column overflow (issue #100 review)", () => {
  it("does not clip menus that open past the cards", () => {
    for (const selector of [".app-shell[data-theme] .tools-panel", ".app-shell[data-theme] .terminal-panel", ".app-shell[data-theme] .app-panel", ".app-shell[data-theme] .right-rail"]) {
      expect(ruleBody(selector), selector).toMatch(/overflow:\s*visible/);
      expect(ruleBody(selector), selector).not.toMatch(/overflow:\s*hidden/);
    }
  });
});

describe("inner corner radii of card children (issue #100 review)", () => {
  const INNER = "var(--card-inner-radius)".replace(/[()]/g, "\\$&");

  it("derives the inner radius from the 12 px card radius less its 1 px border", () => {
    expect(ruleBody(".app-shell[data-theme]")).toMatch(/--card-inner-radius:\s*11px/);
    expect(ruleBody(".app-shell[data-theme] .tools-panel")).toMatch(/border-radius:\s*var\(--card-radius\)/);
    expect(ruleBody(".app-shell[data-theme] .tools-panel")).toMatch(/border:\s*1px solid/);
  });

  it("rounds the children that sit on the app card's top and bottom corners", () => {
    expect(ruleBody(".app-shell[data-theme] .app-panel-header")).toMatch(new RegExp(`border-radius:\\s*${INNER} ${INNER} 0 0`));
    expect(ruleBody(".app-shell[data-theme] .app-panel-content")).toMatch(new RegExp(`border-radius:\\s*0 0 ${INNER} ${INNER}`));
    expect(ruleBody('.app-shell[data-theme] .app-panel-content[data-headerless="true"]')).toMatch(new RegExp(`border-radius:\\s*${INNER}`));
    expect(ruleBody(".app-shell[data-theme] .right-rail-design")).toMatch(/margin-top:\s*auto/);
  });

  it("rounds the tools card children: the sidebar content takes the card corners", () => {
    expect(ruleBody(".app-shell[data-theme] .workspace-sidebar-content")).toMatch(new RegExp(`border-radius:\\s*${INNER}\\s*(;|$)`));
    expect(ruleBody(".app-shell[data-theme] .tool-content")).toMatch(new RegExp(`border-radius:\\s*0 ${INNER} ${INNER} 0`));
  });

  it("rounds the stage views, terminal surface and code workspace, which fill the stage", () => {
    for (const selector of [
      ".app-shell[data-theme] .terminal-panel .workspace-view-terminal",
      ".app-shell[data-theme] .terminal-panel .workspace-view-code",
      ".app-shell[data-theme] .terminal-panel .terminal-surface",
      ".app-shell[data-theme] .terminal-panel .code-workspace",
    ]) {
      expect(ruleBody(selector), selector).toMatch(new RegExp(`border-radius:\\s*${INNER}`));
    }
  });
});
