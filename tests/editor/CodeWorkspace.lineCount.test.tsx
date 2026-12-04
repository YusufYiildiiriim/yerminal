import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeWorkspace, type EditorFileTab } from "../../src/features/editor/CodeWorkspace";
import { acquireEditorTabModel, noteEditorTabEdit, releaseEditorTabModel } from "../../src/features/editor/editorModelStore";

const TAB = "line-count-tab";
const group = { id: "group-1", name: "Editor 1", tabIds: [TAB], activeTabId: TAB };

afterEach(() => { cleanup(); releaseEditorTabModel(TAB); });

describe("editor status bar line count", () => {
  it("follows the Monaco model when a newline is typed", () => {
    const model = {
      text: "const a = 1;", version: 1, dispose: vi.fn(),
      getValue: () => model.text,
      getLineCount: () => model.text.split("\n").length,
      getAlternativeVersionId: () => model.version,
    };
    acquireEditorTabModel(TAB, () => model as never);
    const tab: EditorFileTab = { id: TAB, root: "C:/repo", path: "C:/repo/a.ts", name: "a.ts", status: "ready", content: "const a = 1;", savedContent: "const a = 1;", error: null, sourceLabel: null, sourceCommitId: null, snapshot: null, isSaving: false, saveError: null };
    const view = render(<CodeWorkspace workspaceId="workspace-1" tabs={[tab]} groups={[group]} activeGroupId="group-1"
      onSelect={vi.fn()} onActivateGroup={vi.fn()} onClose={vi.fn()} onChange={vi.fn()} onSave={vi.fn()}
      onMoveTab={vi.fn()} onCloseGroup={vi.fn()} onModeState={vi.fn()} />);
    const statusbar = () => view.container.querySelector(".code-editor-statusbar") as HTMLElement;
    expect(statusbar()).toHaveTextContent("1 lines");
    act(() => { model.text += "\nconst b = 2;"; model.version += 1; noteEditorTabEdit(TAB); });
    expect(statusbar()).toHaveTextContent("2 lines");
  });
});
