import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";

/** Result of the `configure_claude_status_line` command. */
export type ClaudeStatusLineReport = {
  state: "off" | "active" | "own" | "removed" | "failed";
  /** The Claude settings file yerminal would change. */
  settingsFile: string | null;
  error: string | null;
};

let report: ClaudeStatusLineReport | null = null;
let queue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Adds the status line to Claude Code's settings, or removes it. Calls run one after another, so the last one wins. */
export function configureClaudeStatusLine(enabled: boolean): Promise<void> {
  queue = queue
    .then(() => invoke<ClaudeStatusLineReport | undefined>("configure_claude_status_line", { enabled }))
    .catch((error): ClaudeStatusLineReport => ({ state: "failed", settingsFile: null, error: String(error) }))
    .then((next) => {
      report = next ?? null;
      for (const listener of listeners) listener();
    });
  return queue;
}

export function useClaudeStatusLineReport(): ClaudeStatusLineReport | null {
  return useSyncExternalStore(subscribe, () => report);
}

/** Why the status line is not there although the user allowed it; null when nothing is wrong. */
export function claudeStatusLineProblem(current: ClaudeStatusLineReport | null): string | null {
  if (current?.state === "own") return "Claude Code already has a status line of your own, and yerminal does not replace it.";
  if (current?.state === "removed") return "The yerminal status line was removed from Claude Code's settings. Turn Claude limits off and on in Settings > Terminal to add it again.";
  if (current?.state === "failed") return current.error ?? "The status line could not be set up.";
  return null;
}

/** Shown in place of the Claude limits while there are none. */
export function claudeLimitsNote(current: ClaudeStatusLineReport | null): string {
  if (current?.state === "off") return "Not available: yerminal does not have your permission to read Claude limits. Turn on Claude limits in Settings > Terminal.";
  const problem = claudeStatusLineProblem(current);
  return problem ? `Not available. ${problem}` : "Not available yet. Limits appear after the next reply in Claude Code (Pro or Max plan).";
}
