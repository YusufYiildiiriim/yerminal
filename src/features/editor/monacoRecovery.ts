/** Delays (ms) of the silent background reloads tried before an editor load failure is shown. */
export const EDITOR_AUTO_RETRY_DELAYS: readonly number[] = [400, 1500, 4000];

/**
 * True when Monaco's DOM is on screen but its layout styles did not apply: long lines then wrap
 * and overlap instead of scrolling. Monaco's own stylesheet keeps `.view-lines` on one line.
 */
export function monacoRenderIsBroken(root: ParentNode | null | undefined): boolean {
  const lines = root?.querySelectorAll(".view-lines");
  if (!lines || lines.length === 0) return false;
  return [...lines].some((node) => getComputedStyle(node).whiteSpace !== "nowrap");
}

type Remeasurable = { editor: { remeasureFonts?: () => void } };
type Layoutable = { layout(): void };

/**
 * Re-measures fonts once web fonts finish loading: Monaco measures glyphs when it is created, and a font
 * that arrives later leaves it with wrong widths and line heights. Returns a cancel function.
 */
export function remeasureWhenFontsLoad(monaco: Remeasurable, editor: Layoutable): () => void {
  let active = true;
  const remeasure = () => {
    if (!active) return;
    try { monaco.editor.remeasureFonts?.(); editor.layout(); } catch { /* editor already disposed */ }
  };
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  void fonts?.ready.then(remeasure, () => undefined);
  fonts?.addEventListener?.("loadingdone", remeasure);
  return () => { active = false; fonts?.removeEventListener?.("loadingdone", remeasure); };
}

/**
 * Checks the editor after its first frames; when its rendering is broken it first re-measures and lays
 * out again, and if that does not help it calls `rebuild` so the owner recreates the editor.
 * Returns a cancel function.
 */
export function watchMonacoRender(root: () => ParentNode | null | undefined, monaco: Remeasurable, editor: Layoutable, rebuild: () => void): () => void {
  let active = true;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, run: () => void) => { timers.push(setTimeout(() => { if (active) run(); }, ms)); };
  later(150, () => {
    if (!monacoRenderIsBroken(root())) return;
    try { monaco.editor.remeasureFonts?.(); editor.layout(); } catch { /* disposed */ }
    later(150, () => { if (monacoRenderIsBroken(root())) rebuild(); });
  });
  return () => { active = false; timers.forEach(clearTimeout); };
}
