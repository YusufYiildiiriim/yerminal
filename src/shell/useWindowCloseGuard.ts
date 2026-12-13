import { useEffect, useRef, useState, type RefObject } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { choiceOutcome, hostedAppNames, planWindowClose, type CloseChoice } from "../features/app-panel/closeApps";
import type { CloseTerminalItem } from "../features/app-panel/CloseAppsDialog";
import { isEditorTabUnsaved, type EditorWorkspaceState } from "../features/editor/editorWorkspaceState";
import type { TerminalSession } from "../features/terminal/terminalTypes";

type UseWindowCloseGuardArgs = {
  editorWorkspacesRef: RefObject<Record<string, EditorWorkspaceState>>;
  terminalsRef: RefObject<TerminalSession[]>;
  /** The editor's own save path (the same one the tab save uses). */
  saveEditorFile: (tabId: string, workspaceId?: string) => Promise<void>;
};

export type UnsavedFile = { id: string; name: string; workspaceId: string; folder: string };

/** Folder of a file relative to its workspace root, with forward slashes ("src/app"); empty for a root file. */
export function unsavedFolder(root: string, path: string): string {
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = normalize(root);
  let relative = normalize(path);
  if (base && relative.toLowerCase().startsWith(base.toLowerCase() + "/")) relative = relative.slice(base.length + 1);
  const slash = relative.lastIndexOf("/");
  return slash < 0 ? "" : relative.slice(0, slash);
}

export type ClosePrompt = {
  terminals: CloseTerminalItem[];
  apps: string[];
  unsaved: UnsavedFile[];
  answer: (choice: CloseChoice) => void;
  /** Saves one unsaved file through the editor, then refreshes the list. */
  save: (tabId: string) => Promise<void>;
  /** Saves every unsaved file; closes when none is left, otherwise the dialog stays open. */
  saveAll: () => Promise<void>;
};

/** Unsaved editor tabs across every workspace, one entry per tab. */
export function unsavedFiles(workspaces: Record<string, EditorWorkspaceState>): UnsavedFile[] {
  const byId = new Map<string, UnsavedFile>();
  for (const [workspaceId, workspace] of Object.entries(workspaces)) {
    for (const tab of workspace.tabs) {
      if (tab.isSaving || isEditorTabUnsaved(tab)) byId.set(tab.id, { id: tab.id, name: tab.name, workspaceId, folder: unsavedFolder(tab.root, tab.path) });
    }
  }
  return [...byId.values()];
}

// The save state lands in the editor refs after a render; one macrotask lets that happen before the list is read again.
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function useWindowCloseGuard({ editorWorkspacesRef, terminalsRef, saveEditorFile }: UseWindowCloseGuardArgs) {
  const [closePrompt, setClosePrompt] = useState<ClosePrompt | null>(null);
  // The listener is registered once; it reads the latest save function through this ref.
  const saveRef = useRef(saveEditorFile);
  saveRef.current = saveEditorFile;
  // Native close requests do not pass through beforeunload, so guard them in Tauri too.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const appWindow = getCurrentWindow();
        const stop = await appWindow.onCloseRequested(async (event) => {
          const unsaved = unsavedFiles(editorWorkspacesRef.current);
          const runningTerminals: CloseTerminalItem[] = terminalsRef.current
            .filter((terminal) => !terminal.exited)
            .map((terminal) => ({ id: terminal.id, name: terminal.name, folder: terminal.workingDirectory, openedAt: terminal.openedAt }));
          // One flow: terminals, unsaved files and hosted apps are listed in the same close dialog.
          const apps = await hostedAppNames();
          const plan = planWindowClose({ unsavedNames: unsaved.map((file) => file.name), runningTerminals: runningTerminals.length, hostedApps: apps.length });
          if (plan.kind === "none") return;
          event.preventDefault();

          const refresh = async () => {
            await settle();
            setClosePrompt((current) => current && { ...current, unsaved: unsavedFiles(editorWorkspacesRef.current) });
          };
          let finish: (choice: CloseChoice) => void = () => undefined;
          const save = async (tabId: string) => {
            const file = unsavedFiles(editorWorkspacesRef.current).find((item) => item.id === tabId);
            if (!file) return;
            await saveRef.current(file.id, file.workspaceId);
            await refresh();
          };
          const saveAll = async () => {
            for (const file of unsavedFiles(editorWorkspacesRef.current)) await saveRef.current(file.id, file.workspaceId);
            await settle();
            if (unsavedFiles(editorWorkspacesRef.current).length === 0) finish("close-apps");
            else await refresh();
          };

          const choice = await new Promise<CloseChoice>((resolve) => {
            finish = resolve;
            setClosePrompt({ terminals: runningTerminals, apps, unsaved, answer: resolve, save, saveAll });
          });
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
