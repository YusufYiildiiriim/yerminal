import { useEffect, useRef, useState } from "react";
import type { editor } from "monaco-editor/editor";
import type { EditorLanguageId } from "./editorLanguages";
import { loadMonaco, type MonacoRuntime } from "./monacoRuntime";
import { acquireEditorTabModel, discardEditorTabModel, getEditorTabViewState, noteEditorTabEdit, setEditorTabViewState } from "./editorModelStore";
import type { ThemeId } from "../settings/SettingsDialog";
import { applyYerminalTheme } from "./monacoTheme";
import { reportEditorCursor } from "./editorCursorStore";
import "./monaco-editor.css";

export type MonacoCodeEditorProps = {
  id: string; path: string; name: string;
  /** Initial content, read only when the tab's model is created. After that the Monaco model owns the content. */
  value: string; readOnly: boolean;
  enabledLanguages: readonly EditorLanguageId[]; fontFamily: string; fontSize: number; theme: ThemeId; minimap?: boolean;
  onSave: () => void;
};
type MountedEditor = { runtime: MonacoRuntime; model: editor.ITextModel; editor: editor.IStandaloneCodeEditor };
let nextModelId = 0;

export function MonacoCodeEditor(props: MonacoCodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props); latest.current = props;
  const [mounted, setMounted] = useState<MountedEditor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [languageError, setLanguageError] = useState(false);

  useEffect(() => {
    let closed = false;
    let dispose: (() => void) | undefined;
    setError(null);
    void loadMonaco().then((runtime) => {
      if (closed || !host.current) return;
      const current = latest.current;
      const { monaco } = runtime;
      const model = acquireEditorTabModel(current.id, () => monaco.editor.createModel(current.value, "plaintext", monaco.Uri.parse(`inmemory://yerminal/${++nextModelId}/${encodeURIComponent(current.name)}`)));
      model.updateOptions({ tabSize: 4, insertSpaces: true });
      let instance: editor.IStandaloneCodeEditor;
      try {
        instance = monaco.editor.create(host.current, { model, automaticLayout: true, readOnly: current.readOnly, ariaLabel: (current.readOnly ? "Contents of " : "Edit ") + current.name, fontFamily: current.fontFamily, fontSize: current.fontSize, minimap: { enabled: current.minimap !== false }, scrollBeyondLastLine: false, wordBasedSuggestions: "currentDocument", padding: { top: 12 }, theme: "vs-dark" });
      } catch (reason) { discardEditorTabModel(current.id); throw reason; }
      const savedViewState = getEditorTabViewState(current.id);
      if (savedViewState) instance.restoreViewState(savedViewState);
      // Per keystroke this only updates the store; React hears about it through the store's dirty listeners on flips.
      const changes = instance.onDidChangeModelContent(() => {
        if (!latest.current.readOnly) noteEditorTabEdit(current.id);
      });
      const cursorChanges = instance.onDidChangeCursorPosition((event) => reportEditorCursor(current.id, { line: event.position.lineNumber, column: event.position.column }));
      const startPosition = instance.getPosition();
      if (startPosition) reportEditorCursor(current.id, { line: startPosition.lineNumber, column: startPosition.column });
      instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { if (!latest.current.readOnly) latest.current.onSave(); });
      // Teardown keeps the model alive for the next switch; the model is released only when its tab closes.
      dispose = () => {
        try { setEditorTabViewState(current.id, instance.saveViewState()); } catch { /* model already released with its tab */ }
        changes.dispose(); cursorChanges.dispose(); reportEditorCursor(current.id, null); instance.dispose();
      };
      setMounted({ runtime, model, editor: instance });
    }).catch(() => { if (!closed) setError("Could not load the editor. Your file content is preserved."); });
    return () => { closed = true; dispose?.(); };
  }, [props.id, attempt]);

  useEffect(() => {
    if (!mounted) return;
    mounted.editor.updateOptions({ fontFamily: props.fontFamily, fontSize: props.fontSize, readOnly: props.readOnly, minimap: { enabled: props.minimap !== false }, ariaLabel: (props.readOnly ? "Contents of " : "Edit ") + props.name });
    applyYerminalTheme(mounted.runtime.monaco, host.current, props.theme);
  }, [mounted, props.fontFamily, props.fontSize, props.readOnly, props.name, props.theme, props.minimap]);

  useEffect(() => {
    if (!mounted) return;
    let current = true;
    const { languages, monaco } = mounted.runtime;
    languages.setEnabled(props.enabledLanguages);
    monaco.editor.setModelLanguage(mounted.model, "plaintext");
    setLanguageError(false);
    void languages.ensure(props.path).then((language) => { if (current) monaco.editor.setModelLanguage(mounted.model, language); }).catch(() => { if (current) setLanguageError(true); });
    return () => { current = false; };
  }, [mounted, props.path, props.enabledLanguages]);

  return <div className="monaco-code-editor-shell">
    {error ? <div className="code-editor-message" role="alert">{error}<button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry editor</button></div> : !mounted && <div className="monaco-loading" role="status">Loading editor…</div>}
    {languageError && <div className="monaco-language-error" role="status">Syntax support could not load. Editing as plain text.</div>}
    <div className="monaco-code-editor" ref={host} />
  </div>;
}
