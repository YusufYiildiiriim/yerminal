import { useEffect, useRef, useState } from "react";
import type { editor } from "monaco-editor/editor";
import type { EditorLanguageId } from "./editorLanguages";
import { loadMonaco, type MonacoRuntime } from "./monacoRuntime";
import { acquireEditorTabModel, discardEditorTabModel, getEditorTabViewState, noteEditorTabEdit, setEditorTabViewState } from "./editorModelStore";
import type { ThemeId } from "../settings/SettingsDialog";
import { applyYerminalTheme } from "./monacoTheme";
import { reportEditorCursor } from "./editorCursorStore";
import { EDITOR_AUTO_RETRY_DELAYS, remeasureWhenFontsLoad, watchMonacoRender } from "./monacoRecovery";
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
/** Temporary zoom limits (px) for Ctrl+wheel and Ctrl+=/-; the saved font size setting is never changed. */
export const ZOOM_MIN_FONT_SIZE = 8;
export const ZOOM_MAX_FONT_SIZE = 40;
/** Next zoom offset (px added to the saved font size). A null step resets to the saved size. */
export function nextEditorZoomOffset(baseSize: number, offset: number, step: number | null): number {
  if (step === null) return 0;
  return Math.min(ZOOM_MAX_FONT_SIZE, Math.max(ZOOM_MIN_FONT_SIZE, baseSize + offset + step)) - baseSize;
}

export function MonacoCodeEditor(props: MonacoCodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props); latest.current = props;
  const [mounted, setMounted] = useState<MountedEditor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Silent background reloads used so far; the error and its Retry button show only after they run out. */
  const autoRetries = useRef(0);
  const reloadInBackground = () => {
    if (autoRetries.current >= EDITOR_AUTO_RETRY_DELAYS.length) return false;
    autoRetries.current += 1;
    return true;
  };
  const [languageError, setLanguageError] = useState(false);
  /** Temporary zoom offset for this editor, kept until the tab's editor is recreated. */
  const [zoom, setZoom] = useState(0);
  const zoomStep = (step: number | null) => setZoom((offset) => nextEditorZoomOffset(latest.current.fontSize, offset, step));
  const zoomRef = useRef(zoomStep); zoomRef.current = zoomStep;

  useEffect(() => {
    let closed = false;
    let dispose: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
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
      // Zoom lives inside Monaco: its keybinding service and wheel handler run before host DOM listeners can see the event.
      const zoomBy = (step: number | null) => zoomRef.current(step);
      const ctrl = monaco.KeyMod.CtrlCmd;
      instance.addCommand(ctrl | monaco.KeyCode.Equal, () => zoomBy(1));
      instance.addCommand(ctrl | monaco.KeyMod.Shift | monaco.KeyCode.Equal, () => zoomBy(1));
      instance.addCommand(ctrl | monaco.KeyCode.NumpadAdd, () => zoomBy(1));
      instance.addCommand(ctrl | monaco.KeyCode.Minus, () => zoomBy(-1));
      instance.addCommand(ctrl | monaco.KeyCode.NumpadSubtract, () => zoomBy(-1));
      instance.addCommand(ctrl | monaco.KeyCode.Digit0, () => zoomBy(null));
      instance.addCommand(ctrl | monaco.KeyCode.Numpad0, () => zoomBy(null));
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey || event.deltaY === 0) return;
        event.preventDefault(); event.stopPropagation();
        zoomBy(event.deltaY < 0 ? 1 : -1);
      };
      const wheelRoot = instance.getDomNode();
      wheelRoot?.addEventListener("wheel", onWheel, { capture: true, passive: false });
      const stopFontWatch = remeasureWhenFontsLoad(monaco, instance);
      // A broken first render (styles missing, lines wrapping over each other) rebuilds the editor; the model and its text stay.
      const stopRenderWatch = watchMonacoRender(() => host.current, monaco, instance, () => { if (reloadInBackground()) { setMounted(null); setAttempt((value) => value + 1); } });
      // Teardown keeps the model alive for the next switch; the model is released only when its tab closes.
      dispose = () => {
        try { setEditorTabViewState(current.id, instance.saveViewState()); } catch { /* model already released with its tab */ }
        stopFontWatch(); stopRenderWatch(); changes.dispose(); cursorChanges.dispose(); wheelRoot?.removeEventListener("wheel", onWheel, true); reportEditorCursor(current.id, null); instance.dispose();
      };
      setMounted({ runtime, model, editor: instance });
    }).catch(() => {
      if (closed) return;
      const delay = EDITOR_AUTO_RETRY_DELAYS[autoRetries.current];
      if (reloadInBackground()) retryTimer = setTimeout(() => setAttempt((value) => value + 1), delay);
      else setError("Could not load the editor. Your file content is preserved.");
    });
    return () => { closed = true; clearTimeout(retryTimer); dispose?.(); };
  }, [props.id, attempt]);

  useEffect(() => {
    if (!mounted) return;
    mounted.editor.updateOptions({ fontFamily: props.fontFamily, fontSize: Math.min(ZOOM_MAX_FONT_SIZE, Math.max(ZOOM_MIN_FONT_SIZE, props.fontSize + zoom)), readOnly: props.readOnly, minimap: { enabled: props.minimap !== false }, ariaLabel: (props.readOnly ? "Contents of " : "Edit ") + props.name });
    applyYerminalTheme(mounted.runtime.monaco, host.current, props.theme);
  }, [mounted, props.fontFamily, props.fontSize, zoom, props.readOnly, props.name, props.theme, props.minimap]);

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
    {error ? <div className="code-editor-message" role="alert">{error}<button type="button" className="code-editor-retry" onClick={() => { autoRetries.current = 0; setAttempt((value) => value + 1); }}>Retry editor</button></div> : !mounted && <div className="monaco-loading" role="status">Loading editor…</div>}
    {languageError && <div className="monaco-language-error" role="status">Syntax support could not load. Editing as plain text.</div>}
    <div className="monaco-code-editor" ref={host} />
  </div>;
}
