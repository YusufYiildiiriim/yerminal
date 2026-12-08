import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { ToolId } from "../features/workspace/toolDefinitions";
import type { TerminalOpenAsk } from "../features/terminal/terminalOpenTarget";
import type { TerminalSession, TerminalWorkspace } from "../features/terminal/terminalTypes";

type UseKeyboardShortcutsArgs = {
  terminalOpenPrompt: { ask: TerminalOpenAsk; folder: string | null; groupId: string | null } | null;
  settingsOpen: boolean;
  quickOpenOpen: boolean;
  setQuickOpenOpen: Dispatch<SetStateAction<boolean>>;
  setActiveTool: Dispatch<SetStateAction<ToolId>>;
  setActiveMainView: Dispatch<SetStateAction<"code" | "terminals">>;
  startTerminal: (showInTabs?: boolean, folder?: string, ask?: TerminalOpenAsk, fixedGroupId?: string) => Promise<TerminalSession | null>;
  closeTerminal: (id: string, skipConfirm?: boolean) => Promise<void>;
  activeTerminalId: string | null;
  splitActiveTerminal: (direction: "horizontal" | "vertical", terminalId?: string) => Promise<void>;
  activeGroupTerminals: TerminalSession[];
  focusTerminal: (id: string) => void;
  focusedTerminalView: string | null;
  activeTerminalWorkspace: TerminalWorkspace | undefined;
  activeViewKey: string;
  setTerminalViews: Dispatch<SetStateAction<Record<string, string | null>>>;
  /** Leaves single-terminal focus mode and shows the whole group again. */
  exitTerminalFocus: () => void;
};

export function useKeyboardShortcuts({ terminalOpenPrompt, settingsOpen, quickOpenOpen, setQuickOpenOpen, setActiveTool, setActiveMainView, startTerminal, closeTerminal, activeTerminalId, splitActiveTerminal, activeGroupTerminals, focusTerminal, focusedTerminalView, activeTerminalWorkspace, activeViewKey, setTerminalViews, exitTerminalFocus }: UseKeyboardShortcutsArgs) {
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const target = event.target;
      const isTerminalInput = target instanceof HTMLElement && target.matches(".xterm-helper-textarea");
      const isEditorInput = target instanceof HTMLElement && Boolean(target.closest(".monaco-code-editor"));
      const isTextEntry = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable);
      const consumeShortcut = () => { event.preventDefault(); event.stopPropagation(); };
      const hasAppModifier = event.ctrlKey || event.metaKey;
      const isQuickOpenShortcut = hasAppModifier && !event.altKey && !event.shiftKey && key === "p";
      // Esc leaves terminal focus mode. Inside the terminal Esc belongs to the shell (vim, readline), so it needs Shift there.
      if (key === "escape" && focusedTerminalView && activeTerminalWorkspace && !terminalOpenPrompt && !settingsOpen && !quickOpenOpen && !event.ctrlKey && !event.metaKey && !event.altKey && (isTerminalInput ? event.shiftKey : !isTextEntry && !isEditorInput) && !(target instanceof Element && target.closest("[role=dialog], [role=alertdialog], [role=menu]"))) {
        consumeShortcut();
        exitTerminalFocus();
        return;
      }
      if (isTextEntry && !isTerminalInput && !isEditorInput) {
        if (isQuickOpenShortcut) consumeShortcut();
        return;
      }
      const isKnownShortcut = hasAppModifier && !event.altKey && (
        (key === "p" && !event.shiftKey)
        || (event.shiftKey && ["t", "w", "h", "v", "g", "b", "tab"].includes(key))
      );
      if (event.repeat && key !== "tab") {
        if (isKnownShortcut) consumeShortcut();
        return;
      }
      if (isQuickOpenShortcut) {
        consumeShortcut();
        if (!settingsOpen && !quickOpenOpen) setQuickOpenOpen(true);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      if (terminalOpenPrompt) { consumeShortcut(); return; }
      if (event.shiftKey && key === "t") { consumeShortcut(); void startTerminal(); }
      else if (event.shiftKey && key === "w" && activeTerminalId) { consumeShortcut(); void closeTerminal(activeTerminalId); }
      else if (event.shiftKey && key === "h") { consumeShortcut(); void splitActiveTerminal("horizontal"); }
      else if (event.shiftKey && key === "v") { consumeShortcut(); void splitActiveTerminal("vertical"); }
      else if (event.shiftKey && key === "g") { consumeShortcut(); setActiveTool("changes"); setActiveMainView("code"); }
      else if (event.shiftKey && key === "b") { consumeShortcut(); setActiveTool("graph"); setActiveMainView("code"); }
      else if (key === "tab" && activeGroupTerminals.length > 1) {
        consumeShortcut();
        const index = activeGroupTerminals.findIndex((terminal) => terminal.id === activeTerminalId);
        const direction = event.shiftKey ? -1 : 1;
        const next = (index + direction + activeGroupTerminals.length) % activeGroupTerminals.length;
        const nextId = activeGroupTerminals[next].id;
        focusTerminal(nextId);
        if (focusedTerminalView && activeTerminalWorkspace) setTerminalViews((current) => ({ ...current, [activeViewKey]: nextId }));
      }
    };
    window.addEventListener("keydown", handleShortcut, true);
    return () => window.removeEventListener("keydown", handleShortcut, true);
  }, [activeTerminalId, activeTerminalWorkspace, activeGroupTerminals, closeTerminal, focusTerminal, exitTerminalFocus, focusedTerminalView, quickOpenOpen, settingsOpen, splitActiveTerminal, startTerminal, terminalOpenPrompt]);
}
