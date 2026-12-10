import { useEffect, useRef, useState } from "react";
import type { editor } from "monaco-editor/editor";
import type { EditorLanguageId } from "../editor/editorLanguages";
import { loadMonaco, type MonacoRuntime } from "../editor/monacoRuntime";
import { applyYerminalTheme } from "../editor/monacoTheme";
import type { ThemeId } from "../settings/SettingsDialog";
import { diffPosition } from "./diffEditorModel";
import { EDITOR_AUTO_RETRY_DELAYS, remeasureWhenFontsLoad, watchMonacoRender } from "../editor/monacoRecovery";
import "../editor/monaco-editor.css";

export type MonacoDiffViewProps = {
  original: string;
  modified: string;
  path: string;
  enabledLanguages: readonly EditorLanguageId[];
  fontFamily?: string;
  fontSize?: number;
  theme: ThemeId;
  onUnavailable: () => void;
  /** Side by side (default) or one column for Inline. */
  sideBySide?: boolean;
  /** Reports the change position (1-based index, total) whenever Monaco's changes or cursor move. */
  onNavChange?: (nav: { index: number; total: number }) => void;
  /** A request from the owner's footer to step to the next or previous change; each request has a new nonce. */
  navCommand?: { direction: "next" | "previous"; nonce: number };
};
type MountedDiff = { runtime: MonacoRuntime; editor: editor.IStandaloneDiffEditor; original: editor.ITextModel; modified: editor.ITextModel; subscriptions: { dispose(): void }[] };
let nextDiffId = 0;

/** Read-only side-by-side Monaco diff of two full texts. Monaco loads only when this view mounts. */
export function MonacoDiffView(props: MonacoDiffViewProps) {
  const { original, modified, path, enabledLanguages, fontFamily, fontSize, theme, sideBySide = true } = props;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [mounted, setMounted] = useState<MountedDiff | null>(null);
  /** Background rebuilds after a failed load or a broken first render; the text fallback shows only after they run out. */
  const [attempt, setAttempt] = useState(0);
  const autoRetries = useRef(0);

  // The diff is recreated only when the texts or path change; theme, fonts and languages update in place below.
  useEffect(() => {
    let closed = false;
    let created: MountedDiff | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const reload = (delay: number) => { retryTimer = setTimeout(() => { if (!closed) setAttempt((value) => value + 1); }, delay); };
    void loadMonaco().then((runtime) => {
      if (closed || !host.current) return;
      const { monaco } = runtime;
      const id = ++nextDiffId;
      const name = encodeURIComponent(path.split(/[\/]/).pop() ?? path);
      const originalModel = monaco.editor.createModel(original, "plaintext", monaco.Uri.parse(`inmemory://yerminal-diff/${id}/base/${name}`));
      const modifiedModel = monaco.editor.createModel(modified, "plaintext", monaco.Uri.parse(`inmemory://yerminal-diff/${id}/current/${name}`));
      const current = latest.current;
      const instance = monaco.editor.createDiffEditor(host.current, { readOnly: true, originalEditable: false, renderSideBySide: sideBySide, automaticLayout: true, scrollBeyondLastLine: false, fontFamily: current.fontFamily, fontSize: current.fontSize, ariaLabel: "Diff of " + path });
      instance.setModel({ original: originalModel, modified: modifiedModel });
      const modifiedEditor = instance.getModifiedEditor();
      const refresh = () => {
        if (!closed) {
          const next = diffPosition(instance.getLineChanges() ?? [], modifiedEditor.getPosition()?.lineNumber ?? 0);
          latest.current.onNavChange?.(next);
        }
      };
      const stopFontWatch = remeasureWhenFontsLoad(monaco, instance);
      const stopRenderWatch = watchMonacoRender(() => host.current, monaco, instance, () => {
        if (autoRetries.current >= EDITOR_AUTO_RETRY_DELAYS.length) return;
        autoRetries.current += 1;
        reload(0);
      });
      const subscriptions = [instance.onDidUpdateDiff(refresh), modifiedEditor.onDidChangeCursorPosition(refresh), { dispose: stopFontWatch }, { dispose: stopRenderWatch }];
      // Same keys as VS Code's Go to Next / Previous Change. Monaco's goToDiff wraps at both ends.
      modifiedEditor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.F5, () => instance.goToDiff("next"));
      modifiedEditor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.F5, () => instance.goToDiff("previous"));
      created = { runtime, editor: instance, original: originalModel, modified: modifiedModel, subscriptions };
      setMounted(created);
      refresh();
      // Open on the first change, not the top of the file; Monaco waits for the diff computation first.
      instance.revealFirstDiff();
    }).catch(() => {
      if (closed) return;
      const delay = EDITOR_AUTO_RETRY_DELAYS[autoRetries.current];
      if (delay === undefined) { latest.current.onUnavailable(); return; }
      autoRetries.current += 1;
      reload(delay);
    });
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      if (created) {
        created.subscriptions.forEach((subscription) => subscription.dispose());
        created.editor.dispose();
        created.original.dispose();
        created.modified.dispose();
      }
      setMounted(null);
    };
  }, [original, modified, path, attempt]);

  useEffect(() => {
    if (!mounted) return;
    applyYerminalTheme(mounted.runtime.monaco, host.current, theme);
  }, [mounted, theme]);

  const navCommand = props.navCommand;
  useEffect(() => {
    if (!mounted || !navCommand) return;
    mounted.editor.goToDiff(navCommand.direction);
  }, [mounted, navCommand]);

  useEffect(() => {
    if (!mounted) return;
    mounted.editor.updateOptions({ fontFamily, fontSize });
  }, [mounted, fontFamily, fontSize]);

  useEffect(() => {
    if (!mounted) return;
    let current = true;
    const { languages, monaco } = mounted.runtime;
    languages.setEnabled(enabledLanguages);
    void languages.ensure(path).then((language) => {
      if (!current) return;
      monaco.editor.setModelLanguage(mounted.original, language);
      monaco.editor.setModelLanguage(mounted.modified, language);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [mounted, path, enabledLanguages]);

  return <div className="monaco-code-editor-shell diff-monaco-shell">
    <div className="monaco-code-editor diff-monaco" ref={host} />
  </div>;
}
