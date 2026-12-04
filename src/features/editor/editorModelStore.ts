import type { editor } from "monaco-editor/editor";

type TabModelEntry = { model: editor.ITextModel; viewState: editor.ICodeEditorViewState | null };
const tabModels = new Map<string, TabModelEntry>();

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

export function releaseEditorTabModel(tabId: string): void {
  const entry = tabModels.get(tabId);
  if (!entry) return;
  tabModels.delete(tabId);
  entry.model.dispose();
}
