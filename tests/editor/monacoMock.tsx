import type { MonacoCodeEditorProps } from "../../src/features/editor/MonacoCodeEditor";
import { acquireEditorTabModel, noteEditorTabEdit } from "../../src/features/editor/editorModelStore";
// App integration tests exercise persistence and shortcuts through this editor boundary.
// Content lives in a model-shaped object in the real editor model store, so saves and dirty state follow the production path.
// The real adapter lifecycle and browser rendering are verified separately.
type MockModel = { text: string; version: number; dispose: () => void; getValue: () => string; getLineCount: () => number; getAlternativeVersionId: () => number };
function createMockModel(text: string): MockModel {
  const model: MockModel = { text, version: 1, dispose: () => undefined, getValue: () => model.text, getLineCount: () => model.text.split("\n").length, getAlternativeVersionId: () => model.version };
  return model;
}
export function MonacoCodeEditor(props: MonacoCodeEditorProps) {
  const model = acquireEditorTabModel(props.id, () => createMockModel(props.value) as never) as never as MockModel;
  return <div className="monaco-code-editor"><textarea aria-label={(props.readOnly ? "Contents of " : "Edit ") + props.name} readOnly={props.readOnly} defaultValue={model.getValue()} onChange={(event) => {
    if (props.readOnly) return;
    model.text = event.currentTarget.value;
    model.version += 1;
    noteEditorTabEdit(props.id);
  }} onKeyDown={(event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); event.stopPropagation(); if (!props.readOnly) props.onSave(); }
  }} /></div>;
}
