import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { usePageVisible } from "../../shell/usePageVisible";
import { attentionToast, isTerminalInView, shouldNotifyAttention, type AttentionNotice, type AttentionSettings, type AttentionView } from "./terminalAttention";
import { clearTerminalAttention, markTerminalAttention, retainTerminalAttention, terminalAttentionIds } from "./terminalAttentionStore";

export type TerminalAttentionOptions = {
  settings: AttentionSettings;
  mainView: AttentionView["mainView"];
  visibleTerminalIds: readonly string[];
  focusedTerminalId: string | null;
  terminals: readonly { id: string; name: string }[];
  /** Brings a terminal forward after its toast is clicked (the backend already raised the window). */
  onReveal: (sessionId: string) => void;
};

function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    setFocused(document.hasFocus());
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  return focused;
}

function useTauriEvent<T>(name: string, handler: (payload: T) => void) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    listen<T>(name, (event) => { if (!cancelled) handlerRef.current(event.payload); })
      .then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; })
      .catch(() => undefined);
    return () => { cancelled = true; stop?.(); };
  }, [name]);
}

/**
 * Turns the backend's "agent waits for you" notices into a badge and a desktop toast, unless the
 * user is looking at that terminal, and clears the badge once the terminal is seen.
 */
export function useTerminalAttention(options: TerminalAttentionOptions) {
  const windowFocused = useWindowFocused();
  const pageVisible = usePageVisible();
  const { enabled, detectIdle } = options.settings;
  const view: AttentionView = { windowFocused, pageVisible, mainView: options.mainView, visibleTerminalIds: options.visibleTerminalIds, focusedTerminalId: options.focusedTerminalId };
  const latest = useRef({ view, options });
  latest.current = { view, options };

  useEffect(() => {
    if (!isTauri()) return;
    invoke("configure_terminal_attention", { enabled, detectIdle }).catch(() => undefined);
  }, [enabled, detectIdle]);

  useTauriEvent<AttentionNotice>("terminal-attention", (notice) => {
    const { view: current, options: currentOptions } = latest.current;
    if (!notice?.sessionId || !shouldNotifyAttention(notice, current, currentOptions.settings)) return;
    const terminal = currentOptions.terminals.find((item) => item.id === notice.sessionId);
    if (!terminal) return;
    markTerminalAttention(notice.sessionId);
    const { title, body } = attentionToast(notice, terminal.name);
    invoke("show_terminal_attention_toast", { sessionId: notice.sessionId, title, body }).catch(() => undefined);
  });

  useTauriEvent<string>("terminal-attention-activate", (sessionId) => {
    if (typeof sessionId !== "string" || !sessionId) return;
    latest.current.options.onReveal(sessionId);
    clearTerminalAttention(sessionId);
  });

  const visibleKey = options.visibleTerminalIds.join("\n");
  useEffect(() => {
    for (const id of terminalAttentionIds()) if (isTerminalInView(id, latest.current.view)) clearTerminalAttention(id);
  }, [windowFocused, pageVisible, options.mainView, visibleKey, options.focusedTerminalId]);

  const terminalKey = options.terminals.map((terminal) => terminal.id).join("\n");
  useEffect(() => {
    retainTerminalAttention(terminalKey ? terminalKey.split("\n") : []);
  }, [terminalKey]);

  useEffect(() => {
    if (!enabled) retainTerminalAttention([]);
  }, [enabled]);
}
