import { useEffect, useState, type RefObject } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { choiceOutcome, hostedAppCount, planWindowClose, type CloseChoice } from "../features/app-panel/closeApps";
import { isEditorTabUnsaved, type EditorWorkspaceState } from "../features/editor/editorWorkspaceState";
import type { TerminalSession } from "../features/terminal/terminalTypes";

type UseWindowCloseGuardArgs = {
  editorWorkspacesRef: RefObject<Record<string, EditorWorkspaceState>>;
  terminalsRef: RefObject<TerminalSession[]>;
};

export function useWindowCloseGuard({ editorWorkspacesRef, terminalsRef }: UseWindowCloseGuardArgs) {
  const [closePrompt, setClosePrompt] = useState<{ text: string; answer: (choice: CloseChoice) => void } | null>(null);
  // Native close requests do not pass through beforeunload, so guard them in Tauri too.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const appWindow = getCurrentWindow();
        const stop = await appWindow.onCloseRequested(async (event) => {
          const unsavedNames = [...new Set(Object.values(editorWorkspacesRef.current)
            .flatMap((workspace) => workspace.tabs)
            .filter((tab) => tab.isSaving || isEditorTabUnsaved(tab))
            .map((tab) => tab.name))];
          const runningTerminalCount = terminalsRef.current.filter((terminal) => !terminal.exited).length;
          // One flow: terminals, unsaved files and hosted apps are asked about together.
          const plan = planWindowClose({ unsavedNames, runningTerminals: runningTerminalCount, hostedApps: await hostedAppCount() });
          if (plan.kind === "none") return;
          event.preventDefault();
          if (plan.kind === "plain") {
            if (await window.confirm(plan.text)) await appWindow.destroy();
            return;
          }
          const choice = await new Promise<CloseChoice>((resolve) => setClosePrompt({ text: plan.text, answer: resolve }));
          setClosePrompt(null);
          const outcome = choiceOutcome(choice);
          if (!outcome.quit) return;
          // Keep apps open: destroying the window releases them to the desktop (the Destroyed handler).
          if (outcome.closeHosted) await invoke("app_panel_close_all").catch(() => undefined);
          await appWindow.destroy();
        });
        if (cancelled) stop();
        else unlisten = stop;
      } catch {
        // Without the listener the window still closes; beforeunload remains the fallback.
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return { closePrompt };
}
