import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireEditorTabModel, getEditorTabModelValue, getEditorTabVersion, getEditorTabViewState, isEditorTabModelDirty, markEditorTabSaved, noteEditorTabEdit, releaseEditorTabModel, retainEditorTab, setEditorTabViewState, subscribeEditorTabDirty, subscribeEditorTabEdits } from "../../src/features/editor/editorModelStore";

function fakeModel() {
  return { dispose: vi.fn(), getValue: () => "", getAlternativeVersionId: () => 1 } as never as import("monaco-editor/editor").editor.ITextModel & { dispose: ReturnType<typeof vi.fn> };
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

// Models report a version that moves on every edit and returns to an earlier value on undo, as Monaco's alternative version id does.
function versionedModel(text = "") {
  const model = { text, version: 1, dispose: vi.fn(), getValue: () => model.text, getAlternativeVersionId: () => model.version };
  return model as typeof model & import("monaco-editor/editor").editor.ITextModel;
}

describe("editor tab dirty state", () => {
  it("derives dirty from the model version against the version at the last save", () => {
    const model = versionedModel("a");
    acquireEditorTabModel("store-tab-1", () => model);
    expect(isEditorTabModelDirty("store-tab-1")).toBe(false);
    model.text = "ab"; model.version = 2; noteEditorTabEdit("store-tab-1");
    expect(isEditorTabModelDirty("store-tab-1")).toBe(true);
    markEditorTabSaved("store-tab-1", getEditorTabVersion("store-tab-1")!);
    expect(isEditorTabModelDirty("store-tab-1")).toBe(false);
  });

  it("stays dirty when an edit lands while a save of the earlier version is in flight", () => {
    const model = versionedModel("a");
    acquireEditorTabModel("store-tab-1", () => model);
    model.text = "ab"; model.version = 2; noteEditorTabEdit("store-tab-1");
    const savedVersion = getEditorTabVersion("store-tab-1")!;
    model.text = "abc"; model.version = 3; noteEditorTabEdit("store-tab-1");
    markEditorTabSaved("store-tab-1", savedVersion);
    expect(isEditorTabModelDirty("store-tab-1")).toBe(true);
  });

  it("returns the model's current value so saves read the editor, not React state", () => {
    const model = versionedModel("typed");
    acquireEditorTabModel("store-tab-1", () => model);
    expect(getEditorTabModelValue("store-tab-1")).toBe("typed");
    expect(getEditorTabModelValue("missing")).toBeNull();
    expect(isEditorTabModelDirty("missing")).toBeNull();
  });

  it("notifies dirty listeners only when dirty flips, not on every edit", () => {
    const model = versionedModel("a");
    acquireEditorTabModel("store-tab-1", () => model);
    const flips = vi.fn();
    const unsubscribe = subscribeEditorTabDirty(flips);
    for (let version = 2; version <= 51; version += 1) { model.version = version; noteEditorTabEdit("store-tab-1"); }
    expect(flips.mock.calls).toEqual([["store-tab-1", true]]);
    markEditorTabSaved("store-tab-1", model.version);
    expect(flips.mock.calls).toEqual([["store-tab-1", true], ["store-tab-1", false]]);
    unsubscribe();
  });

  it("reports every edit to edit listeners", () => {
    const model = versionedModel("a");
    acquireEditorTabModel("store-tab-1", () => model);
    const edits = vi.fn();
    const unsubscribe = subscribeEditorTabEdits(edits);
    model.version = 2; noteEditorTabEdit("store-tab-1");
    model.version = 3; noteEditorTabEdit("store-tab-1");
    expect(edits).toHaveBeenCalledTimes(2);
    unsubscribe();
  });
});
