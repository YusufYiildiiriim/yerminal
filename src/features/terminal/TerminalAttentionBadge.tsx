import { useTerminalNeedsAttention } from "./terminalAttentionStore";

/** Small neutral mark on a terminal row or pane header while that terminal's agent waits for the user. */
export function TerminalAttentionBadge({ sessionId }: { sessionId: string }) {
  if (!useTerminalNeedsAttention(sessionId)) return null;
  return <span className="terminal-attention-badge" role="status" aria-label="Needs attention" title="Waiting for your input" />;
}
