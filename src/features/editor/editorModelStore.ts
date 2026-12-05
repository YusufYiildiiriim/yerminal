import type { editor } from "monaco-editor/editor";

// The model is the source of truth for content. savedVersion is the Monaco alternative version id that matches the
// last load or save; the tab is dirty while the model's current id differs from it.
type TabModelEntry = { model: editor.ITextModel; viewState: editor.ICodeEditorViewState | null; savedVersion: number; dirty: boolean };
const tabModels = new Map<string, TabModelEntry>();
type EditListener = (tabId: string) => void;
type DirtyListener = (tabId: string, dirty: boolean) => void;
const editListeners = new Set<EditListener>();
const dirtyListeners = new Set<DirtyListener>();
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
  // The content the model was created with is the saved state.
  tabModels.set(tabId, { model, viewState: null, savedVersion: model.getAlternativeVersionId(), dirty: false });
  return model;
}

/** Current content of the tab's model, or null when the tab has no model. */
export function getEditorTabModelValue(tabId: string): string | null {
  return tabModels.get(tabId)?.model.getValue() ?? null;
}

/** Version id of the tab's model now; pass it to markEditorTabSaved for the content that was written. */
export function getEditorTabVersion(tabId: string): number | null {
  return tabModels.get(tabId)?.model.getAlternativeVersionId() ?? null;
}

/** Null when the tab has no model. */
export function isEditorTabModelDirty(tabId: string): boolean | null {
  const entry = tabModels.get(tabId);
  return entry ? entry.model.getAlternativeVersionId() !== entry.savedVersion : null;
}

/** Called once per content change of a tab's model. Emits dirty listeners only when the dirty state flips. */
export function noteEditorTabEdit(tabId: string): void {
  const entry = tabModels.get(tabId);
  if (!entry) return;
  syncDirty(tabId, entry);
  for (const listener of editListeners) listener(tabId);
}

/** Records that the content at `version` reached disk. Edits made after that version keep the tab dirty. */
export function markEditorTabSaved(tabId: string, version: number): void {
  const entry = tabModels.get(tabId);
  if (!entry) return;
  entry.savedVersion = version;
  syncDirty(tabId, entry);
}

function syncDirty(tabId: string, entry: TabModelEntry): void {
  const dirty = entry.model.getAlternativeVersionId() !== entry.savedVersion;
  if (dirty === entry.dirty) return;
  entry.dirty = dirty;
  for (const listener of dirtyListeners) listener(tabId, dirty);
}

export function subscribeEditorTabEdits(listener: EditListener): () => void {
  editListeners.add(listener);
  return () => { editListeners.delete(listener); };
}

export function subscribeEditorTabDirty(listener: DirtyListener): () => void {
  dirtyListeners.add(listener);
  return () => { dirtyListeners.delete(listener); };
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

/** Disposes every model and forgets every owner. Test isolation only: the app releases each model when its tab closes. */
export function disposeAllEditorTabModelsForTests(): void {
  for (const tabId of [...tabModels.keys()]) discardEditorTabModel(tabId);
  tabOwners.clear();
}

/** Line count of the tab's model, or null when the tab has no model. */
export function getEditorTabLineCount(tabId: string): number | null {
  return tabModels.get(tabId)?.model.getLineCount() ?? null;
}
