import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ invoke: vi.fn(), sync: vi.fn(), dispose: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: runtime.invoke, isTauri: () => true }));
vi.mock("../../src/features/editor/monacoRuntime", () => ({ syncOpenTypeScriptTabs: runtime.sync, disposeTypeScriptTabSync: runtime.dispose }));
import { useEditorFiles } from "../../src/features/editor/useEditorFiles";
import { acquireEditorTabModel, isEditorTabModelDirty, noteEditorTabEdit, releaseEditorTabModel } from "../../src/features/editor/editorModelStore";
import { createEmptyEditorWorkspaceState, type EditorWorkspaceState } from "../../src/features/editor/editorWorkspaceState";

const TAB = "dirty-state-tab";
const WORKSPACE = "ws-1";

// The Monaco model is the content owner; its version id moves on every edit.
function versionedModel(text: string) {
  const model = { text, version: 1, dispose: vi.fn(), getValue: () => model.text, getAlternativeVersionId: () => model.version };
  return model;
}
function workspaceWithTab(): EditorWorkspaceState {
  const state = createEmptyEditorWorkspaceState();
  state.tabs = [{ id: TAB, root: "C:/repo", path: "C:/repo/a.ts", name: "a.ts", status: "ready", content: "a", savedContent: "a", error: null, sourceLabel: null, sourceCommitId: null, snapshot: null, isSaving: false, saveError: null }];
  state.groups[0].tabIds = [TAB];
  state.groups[0].activeTabId = TAB;
  return state;
}
function typeInto(model: ReturnType<typeof versionedModel>, text: string) {
  model.text = text;
  model.version += 1;
  noteEditorTabEdit(TAB);
}
function hookFor(setEditorWorkspaces: ReturnType<typeof vi.fn>, autoSave: boolean) {
  return renderHook(() => useEditorFiles({
    activeTerminalWorkspace: { id: WORKSPACE } as never,
    editorWorkspaces: { [WORKSPACE]: workspaceWithTab() },
    setEditorWorkspaces,
    editorOperationIdsRef: { current: new Map() },
    settings: { autoSave } as never,
    repoPath: "C:/repo",
    setActiveMainView: vi.fn(),
    setActiveTool: vi.fn(),
  }));
}

beforeEach(() => { runtime.invoke.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); releaseEditorTabModel(TAB); });

describe("editor dirty state lives in the Monaco model", () => {
  it("saves the model's content and marks it clean from the version that was written", async () => {
    const model = versionedModel("a");
    acquireEditorTabModel(TAB, () => model);
    typeInto(model, "ab");
    const hook = hookFor(vi.fn(), false);
    await act(async () => { await hook.result.current.saveEditorFile(TAB, WORKSPACE); });
    expect(runtime.invoke).toHaveBeenCalledWith("write_workspace_text_file", expect.objectContaining({ content: "ab", expectedContent: "a" }));
    expect(isEditorTabModelDirty(TAB)).toBe(false);
  });

  it("auto-saves once, 1 second after the last edit rather than the first", async () => {
    vi.useFakeTimers();
    const model = versionedModel("a");
    acquireEditorTabModel(TAB, () => model);
    hookFor(vi.fn(), true);
    act(() => typeInto(model, "ab"));
    act(() => vi.advanceTimersByTime(600));
    act(() => typeInto(model, "abc"));
    act(() => vi.advanceTimersByTime(600));
    expect(runtime.invoke).not.toHaveBeenCalledWith("write_workspace_text_file", expect.anything());
    act(() => vi.advanceTimersByTime(400));
    expect(runtime.invoke).toHaveBeenCalledOnce();
    expect(runtime.invoke).toHaveBeenCalledWith("write_workspace_text_file", expect.objectContaining({ content: "abc" }));
  });

  it("updates the tab's dirty mirror once per flip, not once per keystroke", async () => {
    const model = versionedModel("a");
    acquireEditorTabModel(TAB, () => model);
    const setEditorWorkspaces = vi.fn();
    hookFor(setEditorWorkspaces, false);
    for (let index = 0; index < 50; index += 1) act(() => typeInto(model, "a" + "x".repeat(index + 1)));
    expect(setEditorWorkspaces).toHaveBeenCalledOnce();
    const next = setEditorWorkspaces.mock.calls[0][0](({ [WORKSPACE]: workspaceWithTab() }));
    expect(next[WORKSPACE].tabs[0].dirty).toBe(true);
  });
});
