vi.unmock("../../src/features/editor/MonacoCodeEditor");
import { Profiler, useEffect, useState } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ load: vi.fn(), ensure: vi.fn(async () => "typescript"), setEnabled: vi.fn(), changed: null as null | (() => void), value: "", version: 1, model: null as any, instance: null as any, create: vi.fn() }));
vi.mock("../../src/features/editor/monacoRuntime", () => ({ loadMonaco: runtime.load }));
import { MonacoCodeEditor } from "../../src/features/editor/MonacoCodeEditor";
import { releaseEditorTabModel, subscribeEditorTabDirty } from "../../src/features/editor/editorModelStore";

// Measures how often the editor workspace re-renders while the user types. The host wires every change
// callback the editor exposes to React state, the way the App did before edits stayed in the Monaco model.
const TAB = "render-count-tab";
let renders = 0;

function EditorHost() {
  const [, setText] = useState("const a = 1;");
  const [, setDirty] = useState(false);
  useEffect(() => subscribeEditorTabDirty((tabId, dirty) => { if (tabId === TAB) setDirty(dirty); }), []);
  return <Profiler id="editor-workspace" onRender={() => { renders += 1; }}>
    <MonacoCodeEditor id={TAB} path="C:/repo/a.ts" name="a.ts" value="const a = 1;" readOnly={false} enabledLanguages={["typescript"]} fontFamily="Consolas" fontSize={13} theme="obsidian" onChange={(value: string) => setText(value)} onSave={() => {}} />
  </Profiler>;
}

beforeEach(() => {
  renders = 0;
  runtime.changed = null;
  runtime.value = "const a = 1;";
  runtime.version = 1;
  runtime.model = { getValue: () => runtime.value, setValue: vi.fn(), getAlternativeVersionId: () => runtime.version, updateOptions: vi.fn(), dispose: vi.fn() };
  runtime.instance = { onDidChangeModelContent: vi.fn((callback: () => void) => { runtime.changed = callback; return { dispose: vi.fn() }; }), addCommand: vi.fn(), getDomNode: vi.fn(() => null), updateOptions: vi.fn(), dispose: vi.fn() };
  runtime.create.mockImplementation(() => runtime.instance);
  runtime.load.mockResolvedValue({ monaco: { editor: { createModel: vi.fn(() => runtime.model), create: runtime.create, setModelLanguage: vi.fn(), defineTheme: vi.fn(), setTheme: vi.fn() }, Uri: { parse: (value: string) => value }, KeyMod: { CtrlCmd: 2048, Shift: 1024 }, KeyCode: { KeyS: 49, Equal: 81, Minus: 83, Digit0: 21, NumpadAdd: 100, NumpadSubtract: 102, Numpad0: 98 } }, languages: { ensure: runtime.ensure, setEnabled: runtime.setEnabled, attach: vi.fn() } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); releaseEditorTabModel(TAB); });

describe("editor workspace renders while typing", () => {
  it("re-renders the editor workspace at most once while typing 50 characters", async () => {
    render(<EditorHost />);
    await waitFor(() => expect(runtime.create).toHaveBeenCalled());
    await act(async () => {});
    const before = renders;
    for (let index = 0; index < 50; index += 1) {
      // One act per keystroke, as separate input events would arrive.
      act(() => { runtime.value += "x"; runtime.version += 1; runtime.changed?.(); });
    }
    // Only the first keystroke changes the dirty state, so one render is the most that typing may cause.
    expect(renders - before).toBeLessThanOrEqual(1);
  });
});
