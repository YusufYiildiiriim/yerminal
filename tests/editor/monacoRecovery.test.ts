import { afterEach, describe, expect, it, vi } from "vitest";
import { monacoRenderIsBroken, watchMonacoRender } from "../../src/features/editor/monacoRecovery";

const editorRoot = (whiteSpace: string) => {
  const root = document.createElement("div");
  const lines = document.createElement("div");
  lines.className = "view-lines";
  lines.style.whiteSpace = whiteSpace;
  root.append(lines);
  document.body.append(root);
  return root;
};

afterEach(() => { document.body.innerHTML = ""; vi.useRealTimers(); });

describe("Monaco render check", () => {
  it("treats wrapping view lines as a broken render and one-line view lines as healthy", () => {
    expect(monacoRenderIsBroken(editorRoot("normal"))).toBe(true);
    expect(monacoRenderIsBroken(editorRoot("nowrap"))).toBe(false);
    expect(monacoRenderIsBroken(document.createElement("div"))).toBe(false);
  });

  it("re-measures first and rebuilds only when the render stays broken", () => {
    vi.useFakeTimers();
    const root = editorRoot("normal");
    const monaco = { editor: { remeasureFonts: vi.fn() } };
    const editor = { layout: vi.fn() };
    const rebuild = vi.fn();
    watchMonacoRender(() => root, monaco, editor, rebuild);
    vi.advanceTimersByTime(150);
    expect(monaco.editor.remeasureFonts).toHaveBeenCalledTimes(1);
    expect(rebuild).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it("leaves a healthy editor alone", () => {
    vi.useFakeTimers();
    const rebuild = vi.fn();
    const monaco = { editor: { remeasureFonts: vi.fn() } };
    watchMonacoRender(() => editorRoot("nowrap"), monaco, { layout: vi.fn() }, rebuild);
    vi.advanceTimersByTime(1_000);
    expect(monaco.editor.remeasureFonts).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
  });
});
