import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireEditorTabModel, getEditorTabViewState, releaseEditorTabModel, retainEditorTab, setEditorTabViewState } from "../../src/features/editor/editorModelStore";

function fakeModel() {
  return { dispose: vi.fn() } as never as import("monaco-editor/editor").editor.ITextModel & { dispose: ReturnType<typeof vi.fn> };
}

// Each open tab instance is one owner (its workspace id). Drain every owner the tests may leave behind.
afterEach(() => {
  for (const tabId of ["store-tab-1", "store-tab-2"]) for (const owner of ["", "ws-a", "ws-b"]) releaseEditorTabModel(tabId, owner);
});

describe("editor tab model store", () => {
  it("creates one persistent model per tab and reuses it on re-acquire", () => {
    const create = vi.fn(fakeModel);
    const first = acquireEditorTabModel("store-tab-1", create);
    const again = acquireEditorTabModel("store-tab-1", create);
    expect(again).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps models for different tabs separate", () => {
    const a = acquireEditorTabModel("store-tab-1", fakeModel);
    const b = acquireEditorTabModel("store-tab-2", fakeModel);
    expect(b).not.toBe(a);
  });

  it("stores view state per tab and returns null for unknown tabs", () => {
    acquireEditorTabModel("store-tab-1", fakeModel);
    expect(getEditorTabViewState("store-tab-1")).toBeNull();
    const viewState = { cursorState: [], viewState: { scrollTop: 120 } } as never;
    setEditorTabViewState("store-tab-1", viewState);
    expect(getEditorTabViewState("store-tab-1")).toBe(viewState);
    expect(getEditorTabViewState("missing")).toBeNull();
  });

  it("disposes the model and forgets its view state on release", () => {
    const model = fakeModel();
    acquireEditorTabModel("store-tab-1", () => model);
    setEditorTabViewState("store-tab-1", { cursorState: [] } as never);
    releaseEditorTabModel("store-tab-1");
    expect(model.dispose).toHaveBeenCalledOnce();
    expect(getEditorTabViewState("store-tab-1")).toBeNull();
  });

  it("keeps a shared model until every workspace that opened the tab releases it", () => {
    const model = fakeModel();
    acquireEditorTabModel("store-tab-1", () => model);
    retainEditorTab("store-tab-1", "ws-a");
    retainEditorTab("store-tab-1", "ws-b");
    releaseEditorTabModel("store-tab-1", "ws-a");
    expect(model.dispose).not.toHaveBeenCalled();
    expect(acquireEditorTabModel("store-tab-1", fakeModel)).toBe(model);
    releaseEditorTabModel("store-tab-1", "ws-b");
    expect(model.dispose).toHaveBeenCalledOnce();
  });

  it("counts a tab instance once when it is retained twice in the same tick", () => {
    const model = fakeModel();
    acquireEditorTabModel("store-tab-1", () => model);
    retainEditorTab("store-tab-1", "ws-a");
    retainEditorTab("store-tab-1", "ws-a");
    releaseEditorTabModel("store-tab-1", "ws-a");
    expect(model.dispose).toHaveBeenCalledOnce();
  });

  it("creates a fresh model after release", () => {
    const create = vi.fn(fakeModel);
    acquireEditorTabModel("store-tab-1", create);
    releaseEditorTabModel("store-tab-1");
    acquireEditorTabModel("store-tab-1", create);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
