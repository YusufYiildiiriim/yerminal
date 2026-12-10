vi.unmock("../../src/features/editor/MonacoCodeEditor");
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ load: vi.fn(), ensure: vi.fn(async () => "typescript"), attach: vi.fn(), release: vi.fn(), setEnabled: vi.fn(), changed: null as null | (() => void), command: null as null | (() => void), commands: {} as Record<number, () => void>, dom: null as null | HTMLElement, value: "", version: 1, model: null as any, instance: null as any, create: vi.fn() }));
vi.mock("../../src/features/editor/monacoRuntime", () => ({ loadMonaco: runtime.load }));
import { MonacoCodeEditor } from "../../src/features/editor/MonacoCodeEditor";
import { getEditorTabModelValue, isEditorTabModelDirty, releaseEditorTabModel } from "../../src/features/editor/editorModelStore";

let tabSeq = 0;
beforeEach(() => {
  base = { ...base, id: "tab-" + (++tabSeq) };
  runtime.changed = null; runtime.commands = {}; runtime.dom = document.createElement("div");
  runtime.version = 1;
  // Monaco bumps the alternative version id on every edit; the store compares it against the saved version.
  runtime.model = { getValue: () => runtime.value, setValue: vi.fn((value: string) => { runtime.value = value; runtime.version += 1; runtime.changed?.(); }), getAlternativeVersionId: () => runtime.version, updateOptions: vi.fn(), dispose: vi.fn() };
  runtime.instance = { onDidChangeModelContent: vi.fn((callback: () => void) => { runtime.changed = callback; return { dispose: vi.fn() }; }), onDidChangeCursorPosition: vi.fn(() => ({ dispose: vi.fn() })), getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })), addCommand: vi.fn((key: number, callback: () => void) => { runtime.commands[key] = callback; if (key === 2048 + 49) runtime.command = callback; }), getDomNode: vi.fn(() => runtime.dom), updateOptions: vi.fn(), dispose: vi.fn() };
  runtime.create.mockImplementation(() => runtime.instance);
  runtime.load.mockResolvedValue({ monaco: { editor: { createModel: vi.fn((value: string) => { runtime.value = value; return runtime.model; }), create: runtime.create, setModelLanguage: vi.fn(), defineTheme: vi.fn(), setTheme: vi.fn() }, Uri: { parse: (value: string) => value }, KeyMod: { CtrlCmd: 2048, Shift: 1024 }, KeyCode: { KeyS: 49, Equal: 81, Minus: 83, Digit0: 21, NumpadAdd: 100, NumpadSubtract: 102, Numpad0: 98 } }, languages: { ensure: runtime.ensure, setEnabled: runtime.setEnabled, attach: runtime.attach } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); releaseEditorTabModel(base.id); });
let base = { id: "tab-0", path: "C:/repo/a.ts", name: "a.ts", value: "const a = 1;", readOnly: false, enabledLanguages: ["typescript"] as const, fontFamily: "Consolas", fontSize: 13, theme: "obsidian" as const, onSave: vi.fn() };

describe("Monaco editor lifecycle", () => {
  it("keeps edits in the model and marks the tab dirty without a React callback per keystroke", async () => {
    const onChange = vi.fn();
    render(<MonacoCodeEditor {...base} {...{ onChange }} />);
    await waitFor(() => expect(runtime.instance.addCommand).toHaveBeenCalled());
    act(() => { runtime.value = "new value"; runtime.version += 1; runtime.changed?.(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(getEditorTabModelValue(base.id)).toBe("new value");
    expect(isEditorTabModelDirty(base.id)).toBe(true);
  });
  it("forwards save to the latest callback without recreating the model", async () => {
    const view = render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.instance.addCommand).toHaveBeenCalled());
    const save = vi.fn();
    view.rerender(<MonacoCodeEditor {...base} onSave={save} />);
    act(() => { runtime.command?.(); });
    expect(save).toHaveBeenCalledOnce();
    expect(runtime.load).toHaveBeenCalledTimes(1);
  });
  it("keeps the model's edits when the value prop changes, and does not reset identical content", async () => {
    const view = render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.instance.addCommand).toHaveBeenCalled());
    view.rerender(<MonacoCodeEditor {...base} value="disk update" />);
    expect(runtime.model.setValue).not.toHaveBeenCalled();
    view.rerender(<MonacoCodeEditor {...base} value="disk update" fontSize={18} />);
    expect(runtime.model.setValue).not.toHaveBeenCalled();
    expect(runtime.instance.updateOptions).toHaveBeenLastCalledWith(expect.objectContaining({ fontSize: 18 }));
  });
  it("keeps the tab model and restores its view state after a tab switch", async () => {
    const view = render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.instance.addCommand).toHaveBeenCalled());
    const viewState = { cursorState: [], viewState: { scrollTop: 240 } };
    runtime.instance.saveViewState = vi.fn(() => viewState);
    runtime.instance.restoreViewState = vi.fn();
    view.unmount();
    expect(runtime.model.dispose).not.toHaveBeenCalled();
    render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.instance.restoreViewState).toHaveBeenCalledWith(viewState));
    expect(runtime.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ model: runtime.model }));
    expect(runtime.model.dispose).not.toHaveBeenCalled();
  });
  it("keeps snapshots read-only and releases the editor on close", async () => {
    const onSave = vi.fn();
    const view = render(<MonacoCodeEditor {...base} readOnly onSave={onSave} />);
    await waitFor(() => expect(runtime.instance.addCommand).toHaveBeenCalled());
    act(() => { runtime.changed?.(); runtime.command?.(); });
    expect(onSave).not.toHaveBeenCalled();
    view.unmount(); expect(runtime.instance.dispose).toHaveBeenCalledOnce(); expect(runtime.model.dispose).not.toHaveBeenCalled();
  });
  it("does not create an editor after a pending import resolves on a closed tab", async () => {
    let resolve!: (value: unknown) => void;
    const loaded = await runtime.load(); runtime.load.mockClear();
    runtime.load.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const view = render(<MonacoCodeEditor {...base} />); view.unmount();
    await act(async () => resolve(loaded));
    expect(loaded.monaco.editor.create).not.toHaveBeenCalled();
  });
  it("keeps Monaco's built-in minimap enabled", async () => {
    render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.create).toHaveBeenCalled());
    expect(runtime.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ minimap: { enabled: true } }));
  });
  it("creates the editor with the minimap setting and applies later changes to the open editor", async () => {
    const view = render(<MonacoCodeEditor {...base} minimap={false} />);
    await waitFor(() => expect(runtime.create).toHaveBeenCalled());
    expect(runtime.create).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ minimap: { enabled: false } }));
    view.rerender(<MonacoCodeEditor {...base} minimap />);
    expect(runtime.instance.updateOptions).toHaveBeenLastCalledWith(expect.objectContaining({ minimap: { enabled: true } }));
    view.rerender(<MonacoCodeEditor {...base} minimap={false} />);
    expect(runtime.instance.updateOptions).toHaveBeenLastCalledWith(expect.objectContaining({ minimap: { enabled: false } }));
  });
  it("zooms inside Monaco: commands and the wheel hook are registered, updateOptions gets a clamped size, saved size is untouched", async () => {
    render(<MonacoCodeEditor {...base} />);
    await waitFor(() => expect(runtime.instance.getDomNode).toHaveBeenCalled());
    const CTRL = 2048, EQUAL = 81, MINUS = 83, ZERO = 21;
    expect(Object.keys(runtime.commands).map(Number)).toEqual(expect.arrayContaining([CTRL | EQUAL, CTRL | MINUS, CTRL | ZERO]));
    const size = () => runtime.instance.updateOptions.mock.calls.at(-1)![0].fontSize;
    const wheel = (deltaY: number, ctrlKey = true) => { const event = new WheelEvent("wheel", { ctrlKey, deltaY, bubbles: true, cancelable: true }); act(() => { runtime.dom!.dispatchEvent(event); }); return event; };
    expect(wheel(-100).defaultPrevented).toBe(true);
    expect(size()).toBe(14);
    act(() => { runtime.commands[CTRL | EQUAL](); });
    expect(size()).toBe(15);
    act(() => { runtime.commands[CTRL | MINUS](); });
    wheel(100);
    expect(size()).toBe(13);
    expect(wheel(-100, false).defaultPrevented).toBe(false);
    expect(size()).toBe(13);
    for (let i = 0; i < 60; i++) act(() => { runtime.commands[CTRL | EQUAL](); });
    expect(size()).toBe(40);
    for (let i = 0; i < 60; i++) act(() => { runtime.commands[CTRL | MINUS](); });
    expect(size()).toBe(8);
    act(() => { runtime.commands[CTRL | ZERO](); });
    expect(size()).toBe(13);
  });
  it("reloads the editor in the background when the first load fails", async () => {
    vi.useFakeTimers();
    try {
      runtime.load.mockRejectedValueOnce(new Error("chunk unavailable"));
      render(<MonacoCodeEditor {...base} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(runtime.create).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it("shows an actionable error once the background reloads also fail, and Retry starts over", async () => {
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 4; i += 1) runtime.load.mockRejectedValueOnce(new Error("chunk unavailable"));
      render(<MonacoCodeEditor {...base} />);
      for (const ms of [500, 2_000, 5_000, 100]) await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      expect(runtime.load).toHaveBeenCalledTimes(4);
      expect(screen.getByRole("alert")).toHaveTextContent("Could not load the editor");
      await act(async () => { screen.getByRole("button", { name: "Retry editor" }).click(); await vi.advanceTimersByTimeAsync(100); });
      expect(runtime.create).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
