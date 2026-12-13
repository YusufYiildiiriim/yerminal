import { describe, expect, it, vi } from "vitest";
import { applyYerminalTheme } from "../../src/features/editor/monacoTheme";

function monacoTarget() {
  const defineTheme = vi.fn();
  const setTheme = vi.fn();
  return { monaco: { editor: { defineTheme, setTheme } }, defineTheme, setTheme };
}

describe("Monaco theme", () => {
  it("paints the Ember editor, gutter, line highlight, selection and minimap from the Ember tokens", () => {
    const target = monacoTarget();

    applyYerminalTheme(target.monaco, null, "ember");

    expect(target.setTheme).toHaveBeenCalledWith("yerminal-ember");
    const [name, data] = target.defineTheme.mock.calls[0];
    expect(name).toBe("yerminal-ember");
    const colors = data.colors as Record<string, string>;
    expect(colors["editor.background"]).toBe("#120D07");
    expect(colors["editorGutter.background"]).toBe("#120D07");
    expect(colors["editor.lineHighlightBackground"]).toBe("#201B13");
    expect(colors["minimap.background"]).toBe("#120D07");
    expect(colors["editor.selectionBackground"]).toMatch(/^#FFC665[0-9a-f]{2}$/i);
    expect(colors["editor.foreground"]).toBe("#ECE1D4");
    expect(colors["editorCursor.foreground"]).toBe("#FFC665");
  });

  it("keeps the other presets on the palette read from the element, with the obsidian fallback", () => {
    const target = monacoTarget();

    applyYerminalTheme(target.monaco, null, "obsidian");

    const [name, data] = target.defineTheme.mock.calls[0];
    expect(name).toBe("yerminal-obsidian");
    expect((data.colors as Record<string, string>)["editor.background"]).toBe("#141418");
  });
});
