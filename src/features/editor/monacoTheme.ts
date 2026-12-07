import type { ThemeId } from "../settings/SettingsDialog";

type ThemeTarget = { editor: { defineTheme(name: string, data: unknown): void; setTheme(name: string): void } };

// Ember editor colours (issue #102). Monaco takes hex values, so these mirror the Ember tokens in themes.css.
const EMBER_EDITOR_COLORS: Record<string, string> = {
  "editor.background": "#120D07",
  "editor.foreground": "#ECE1D4",
  "editorGutter.background": "#120D07",
  "editorLineNumber.foreground": "#9C8F7D",
  "editorLineNumber.activeForeground": "#D4C4B0",
  "editor.lineHighlightBackground": "#201B13",
  "editor.lineHighlightBorder": "#00000000",
  "editor.selectionBackground": "#FFC66540",
  "editor.inactiveSelectionBackground": "#FFC66526",
  "editorCursor.foreground": "#FFC665",
  "minimap.background": "#120D07",
  "scrollbarSlider.background": "#50453580",
};

/** Monaco colour map for one preset. Ember uses fixed tokens; the other presets read the app palette from the element. */
export function monacoThemeColors(theme: ThemeId, readColor: (name: string, fallback: string) => string): Record<string, string> {
  if (theme === "ember") return { ...EMBER_EDITOR_COLORS };
  return { "editor.background": readColor("--theme-editor", "#141418"), "editor.foreground": readColor("--theme-text", "#d4d4d8"), "editorLineNumber.foreground": readColor("--theme-muted", "#85848e"), "editorCursor.foreground": readColor("--theme-accent", "#f59e0b") };
}

/** Applies the app palette to Monaco (shared by the code editor and the diff editor). */
export function applyYerminalTheme(monaco: ThemeTarget, element: HTMLElement | null, theme: ThemeId): void {
  const style = element ? getComputedStyle(element) : null;
  const color = (name: string, fallback: string) => style?.getPropertyValue(name).trim() || fallback;
  const name = "yerminal-" + theme;
  monaco.editor.defineTheme(name, { base: "vs-dark", inherit: true, rules: [], colors: monacoThemeColors(theme, color) });
  monaco.editor.setTheme(name);
}
