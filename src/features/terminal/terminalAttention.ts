import type { TerminalWorkspace } from "./terminalTypes";

/** The backend's `terminal-attention` event: an agent in this terminal seems to wait for the user. */
export type AttentionNotice = { sessionId: string; source: "signal" | "idle"; title: string | null; body: string | null };

/** What the user can see right now; a terminal counts as seen only when all of it lines up. */
export type AttentionView = {
  windowFocused: boolean;
  pageVisible: boolean;
  mainView: "code" | "terminals";
  visibleTerminalIds: readonly string[];
  focusedTerminalId: string | null;
};

export type AttentionSettings = { enabled: boolean; detectIdle: boolean };

/** Both settings are on unless turned off; idle detection is off whenever notifications are. */
export function attentionSettingsOf(settings: { terminalAgentNotifications?: boolean; terminalDetectIdleAgents?: boolean }): AttentionSettings {
  const enabled = settings.terminalAgentNotifications !== false;
  return { enabled, detectIdle: enabled && settings.terminalDetectIdleAgents !== false };
}

export function isTerminalInView(sessionId: string, view: AttentionView): boolean {
  if (!view.windowFocused || !view.pageVisible || view.mainView !== "terminals") return false;
  if (!view.visibleTerminalIds.includes(sessionId)) return false;
  return view.focusedTerminalId === null || view.focusedTerminalId === sessionId;
}

/** One badge and toast per notice, unless the settings turn it off or the user is looking at that terminal. */
export function shouldNotifyAttention(notice: AttentionNotice, view: AttentionView, settings: AttentionSettings): boolean {
  if (!settings.enabled) return false;
  if (notice.source === "idle" && !settings.detectIdle) return false;
  return !isTerminalInView(notice.sessionId, view);
}

const IDLE_BODY = "Output stopped. It may be waiting for your input.";

export function attentionToast(notice: AttentionNotice, terminalName: string): { title: string; body: string } {
  const title = `${terminalName} needs attention`;
  if (notice.source === "idle") return { title, body: IDLE_BODY };
  const parts = [notice.title, notice.body].filter((part): part is string => Boolean(part && part.trim()));
  return { title, body: parts.join(": ") || "Waiting for your input." };
}

/** The workspace and group that hold a terminal, so a toast click can bring it forward from anywhere. */
export function findTerminalOwner(workspaces: readonly TerminalWorkspace[], sessionId: string): { workspaceId: string; groupId: string } | null {
  for (const workspace of workspaces) {
    const group = workspace.groups.find((item) => item.terminalIds.includes(sessionId));
    if (group) return { workspaceId: workspace.id, groupId: group.id };
  }
  return null;
}
