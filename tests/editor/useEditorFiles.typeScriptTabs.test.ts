import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ sync: vi.fn(), dispose: vi.fn() }));
vi.mock("../../src/features/editor/monacoRuntime", () => ({ syncOpenTypeScriptTabs: runtime.sync, disposeTypeScriptTabSync: runtime.dispose }));
import { useEditorFiles } from "../../src/features/editor/useEditorFiles";
import { createEmptyEditorWorkspaceState, type EditorWorkspaceState } from "../../src/features/editor/editorWorkspaceState";

afterEach(cleanup);

function tab(id: string, path: string) {
  return { id, root: "C:/repo", path, name: path.split("/").pop()!, status: "ready" as const, content: "x", savedContent: "x", error: null, sourceLabel: null, sourceCommitId: null, snapshot: null, isSaving: false, saveError: null };
}
function workspace(tabs: ReturnType<typeof tab>[], activeTabId: string): EditorWorkspaceState {
  const state = createEmptyEditorWorkspaceState();
  state.tabs = tabs;
  state.groups[0].tabIds = tabs.map((item) => item.id);
  state.groups[0].activeTabId = activeTabId;
  return state;
}
function lastOpenTypeScriptTabs(): string[] {
  const calls = runtime.sync.mock.calls;
  return [...(calls[calls.length - 1]?.[0] as Set<string>)];
}

describe("TypeScript worker feed from open editor tabs", () => {
  it("cancels a pending worker release when the editor unmounts", () => {
    const hook = renderHook(() => useEditorFiles({
      activeTerminalWorkspace: { id: "ws-1" } as never,
      editorWorkspaces: { "ws-1": workspace([], "") },
      setEditorWorkspaces: vi.fn(),
      editorOperationIdsRef: { current: new Map() },
      settings: { autoSave: false } as never,
      repoPath: "C:/repo",
      setActiveMainView: vi.fn(),
      setActiveTool: vi.fn(),
    }));
    hook.unmount();
    expect(runtime.dispose).toHaveBeenCalledOnce();
  });

  it("keeps the worker fed while switching to a non-TypeScript tab and back, and empties it when the last TS/JS tab closes", () => {
    const tsTab = tab("ts-tab", "C:/repo/a.ts");
    const pyTab = tab("py-tab", "C:/repo/b.py");
    const props = { editorWorkspaces: { "ws-1": workspace([tsTab, pyTab], "ts-tab") } };
    const hook = renderHook((p: typeof props) => useEditorFiles({
      activeTerminalWorkspace: { id: "ws-1" } as never,
      editorWorkspaces: p.editorWorkspaces,
      setEditorWorkspaces: vi.fn(),
      editorOperationIdsRef: { current: new Map() },
      settings: { autoSave: false } as never,
      repoPath: "C:/repo",
      setActiveMainView: vi.fn(),
      setActiveTool: vi.fn(),
    }), { initialProps: props });
    expect(lastOpenTypeScriptTabs()).toEqual(["ts-tab"]);

    hook.rerender({ editorWorkspaces: { "ws-1": workspace([tsTab, pyTab], "py-tab") } });
    expect(lastOpenTypeScriptTabs()).toEqual(["ts-tab"]);

    hook.rerender({ editorWorkspaces: { "ws-1": workspace([tsTab, pyTab], "ts-tab") } });
    expect(lastOpenTypeScriptTabs()).toEqual(["ts-tab"]);

    act(() => hook.rerender({ editorWorkspaces: { "ws-1": workspace([pyTab], "py-tab") } }));
    expect(lastOpenTypeScriptTabs()).toEqual([]);
  });
});
