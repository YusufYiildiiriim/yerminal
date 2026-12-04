import type { editor } from "monaco-editor/editor";

type TabModelEntry = { model: editor.ITextModel; viewState: editor.ICodeEditorViewState | null };
const tabModels = new Map<string, TabModelEntry>();
// Open tab instances per id, keyed by owner (workspace id). Two workspaces can hold tabs with the same id (same
// file), so the model is shared and disposed only when the last owner releases it.
const tabOwners = new Map<string, Set<string>>();

/** Records that one owner (workspace) has this tab open. A second retain of the same instance is a no-op. */
export function retainEditorTab(tabId: string, owner = ""): void {
  const owners = tabOwners.get(tabId) ?? new Set<string>();
  owners.add(owner);
  tabOwners.set(tabId, owners);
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

/** Drops one owner's instance; the model is disposed when no owner remains. Releasing with no owners disposes at once. */
export function releaseEditorTabModel(tabId: string, owner = ""): void {
  const owners = tabOwners.get(tabId);
  if (owners) {
    owners.delete(owner);
    if (owners.size > 0) return;
    tabOwners.delete(tabId);
  }
  discardEditorTabModel(tabId);
}

/** Disposes the model regardless of references, for a model whose editor could not be created. */
export function discardEditorTabModel(tabId: string): void {
  const entry = tabModels.get(tabId);
  if (!entry) return;
  tabModels.delete(tabId);
  entry.model.dispose();
}
