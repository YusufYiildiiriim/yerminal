import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditorFiles } from "../../src/features/editor/useEditorFiles";
import { acquireEditorTabModel, releaseEditorTabModel } from "../../src/features/editor/editorModelStore";
import { createEmptyEditorWorkspaceState } from "../../src/features/editor/editorWorkspaceState";

afterEach(() => { cleanup(); releaseEditorTabModel("close-tab-1"); });

describe("closing an editor tab", () => {
  it("disposes the tab's Monaco model", async () => {
    const model = { dispose: vi.fn(), getAlternativeVersionId: () => 1 } as never;
    acquireEditorTabModel("close-tab-1", () => model);
    const workspace = createEmptyEditorWorkspaceState();
    workspace.tabs = [{ id: "close-tab-1", root: "C:/repo", path: "C:/repo/a.ts", name: "a.ts", status: "ready", content: "a", savedContent: "a", error: null, sourceLabel: null, sourceCommitId: null, snapshot: null, isSaving: false, saveError: null }];
    workspace.groups[0].tabIds = ["close-tab-1"];
    workspace.groups[0].activeTabId = "close-tab-1";
    const hook = renderHook(() => useEditorFiles({
      activeTerminalWorkspace: { id: "ws-1" } as never,
      editorWorkspaces: { "ws-1": workspace },
      setEditorWorkspaces: vi.fn(),
      editorOperationIdsRef: { current: new Map() },
      settings: { autoSave: false } as never,
      repoPath: "C:/repo",
      setActiveMainView: vi.fn(),
      setActiveTool: vi.fn(),
    }));
    await act(async () => { await hook.result.current.closeEditorTab("close-tab-1"); });
    expect(model.dispose).toHaveBeenCalledOnce();
  });
});
