import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTerminalWorkspaces } from "../../src/features/terminal/useTerminalWorkspaces";
import { acquireEditorTabModel, getEditorTabModelValue, releaseEditorTabModel, retainEditorTab } from "../../src/features/editor/editorModelStore";
import { createEmptyEditorWorkspaceState, type EditorWorkspaceState } from "../../src/features/editor/editorWorkspaceState";

const SOLO = "delete-solo-tab";
const SHARED = "delete-shared-tab";

function fakeModel(text: string) {
  return { text, dispose: vi.fn(), getValue: () => text, getAlternativeVersionId: () => 1 } as never;
}
function workspaceWith(tabIds: string[]): EditorWorkspaceState {
  const state = createEmptyEditorWorkspaceState();
  state.tabs = tabIds.map((id) => ({ id, root: "C:/repo", path: "C:/repo/a.ts", name: "a.ts", status: "ready" as const, content: "a", savedContent: "a", error: null, sourceLabel: null, sourceCommitId: null, snapshot: null, isSaving: false, saveError: null }));
  state.groups[0].tabIds = [...tabIds];
  state.groups[0].activeTabId = tabIds[0] ?? null;
  return state;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); releaseEditorTabModel(SOLO, "ws-1"); releaseEditorTabModel(SHARED, "ws-1"); releaseEditorTabModel(SHARED, "ws-2"); });

describe("deleting a workspace releases its editor models", () => {
  it("releases the deleted workspace's tab models and keeps models another workspace still holds", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    acquireEditorTabModel(SOLO, () => fakeModel("solo"));
    acquireEditorTabModel(SHARED, () => fakeModel("shared"));
    retainEditorTab(SOLO, "ws-1");
    retainEditorTab(SHARED, "ws-1");
    retainEditorTab(SHARED, "ws-2");
    const workspace = (id: string, name: string) => ({ id, name, rootPath: "C:/repo", folderPaths: ["C:/repo"], terminalIds: [], groups: [], activeGroupId: "", });
    const hook = renderHook(() => useTerminalWorkspaces({
      terminalWorkspaceState: { workspaces: [workspace("ws-1", "One"), workspace("ws-2", "Two")] as never, activeId: "ws-1" },
      setTerminalWorkspaceState: vi.fn(),
      terminals: [],
      setTerminals: vi.fn(),
      setEditingTerminalId: vi.fn(),
      setTerminalViews: vi.fn(),
      editorWorkspaces: { "ws-1": workspaceWith([SOLO, SHARED]), "ws-2": workspaceWith([SHARED]) },
      setEditorWorkspaces: vi.fn(),
      editorOperationIdsRef: { current: new Map() },
      showToast: vi.fn(),
      dismissToast: vi.fn(),
    }));
    await act(async () => { await hook.result.current.deleteWorkspace(); });
    expect(getEditorTabModelValue(SOLO)).toBeNull();
    expect(getEditorTabModelValue(SHARED)).toBe("shared");
  });
});
