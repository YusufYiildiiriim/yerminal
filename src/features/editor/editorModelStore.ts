import type { editor } from "monaco-editor/editor";

type TabModelEntry = { model: editor.ITextModel; viewState: editor.ICodeEditorViewState | null };
const tabModels = new Map<string, TabModelEntry>();
// Open tab references per id. Two workspaces can hold tabs with the same id (same file), so the model is shared
// and disposed only when the last reference is released.
const tabReferences = new Map<string, number>();

/** Counts one open tab that uses this id. Pair every retain with one release (on tab close). */
export function retainEditorTab(tabId: string): void {
  tabReferences.set(tabId, (tabReferences.get(tabId) ?? 0) + 1);
}

/** Returns the tab's persistent model, creating it on first use. Models outlive editor instances so switches keep undo history. */
export function acquireEditorTabModel(tabId: string, create: () => editor.ITextModel): editor.ITextModel {
  const existing = tabModels.get(tabId);
  if (existing) return existing.model;
  const model = create();
  tabModels.set(tabId, { model, viewState: null });
  return model;
}

export function getEditorTabViewState(tabId: string): editor.ICodeEditorViewState | null {
  return tabModels.get(tabId)?.viewState ?? null;
}

/** Ignored when the tab has no model (already closed), so a late editor teardown cannot resurrect it. */
export function setEditorTabViewState(tabId: string, viewState: editor.ICodeEditorViewState | null): void {
  const entry = tabModels.get(tabId);
  if (entry) entry.viewState = viewState;
}

/** Drops one tab reference; the model is disposed when none remain. Releasing without a reference disposes at once. */
export function releaseEditorTabModel(tabId: string): void {
  const remaining = Math.max(0, (tabReferences.get(tabId) ?? 0) - 1);
  if (remaining > 0) {
    tabReferences.set(tabId, remaining);
    return;
  }
  tabReferences.delete(tabId);
  discardEditorTabModel(tabId);
}

/** Disposes the model regardless of references, for a model whose editor could not be created. */
export function discardEditorTabModel(tabId: string): void {
  const entry = tabModels.get(tabId);
  if (!entry) return;
  tabModels.delete(tabId);
  entry.model.dispose();
}
