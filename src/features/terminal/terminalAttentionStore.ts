import { useSyncExternalStore } from "react";

// Terminals whose agent waits for the user. The attention hook writes it; the sidebar rows
// and pane headers read it, so no props have to be threaded through the layout.
let ids: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function update(next: ReadonlySet<string>) {
  if (next === ids) return;
  ids = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function terminalAttentionIds(): ReadonlySet<string> {
  return ids;
}

export function markTerminalAttention(sessionId: string) {
  if (!ids.has(sessionId)) update(new Set([...ids, sessionId]));
}

export function clearTerminalAttention(sessionId: string) {
  if (ids.has(sessionId)) update(new Set([...ids].filter((id) => id !== sessionId)));
}

/** Drops the badges of terminals that no longer exist. */
export function retainTerminalAttention(sessionIds: readonly string[]) {
  const keep = [...ids].filter((id) => sessionIds.includes(id));
  if (keep.length !== ids.size) update(new Set(keep));
}

export function resetTerminalAttention() {
  update(new Set());
}

export function useTerminalNeedsAttention(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => ids.has(sessionId));
}
