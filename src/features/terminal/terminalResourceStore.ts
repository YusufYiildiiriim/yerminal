import { useSyncExternalStore } from "react";

export type TerminalResourceMetric = { sessionId: string; available: boolean; processCount: number; memoryBytes: number; cpuPercent: number | null };

/** CPU above this share (percent) is drawn as a hot meter. */
export const TERMINAL_CPU_HOT_PERCENT = 80;

type StoreState = { monitoring: boolean; metrics: Map<string, TerminalResourceMetric> };

// One store for the resource monitor: the usage strip owns the single poll and publishes its results here,
// the sidebar rows and pane headers read them. Nothing else polls.
let state: StoreState = { monitoring: false, metrics: new Map() };
const listeners = new Set<() => void>();

function update(next: StoreState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The graph turns the monitor on while it is mounted; turning it off drops the last values. */
export function setTerminalResourceMonitor(monitoring: boolean) {
  if (state.monitoring === monitoring && (monitoring || state.metrics.size === 0)) return;
  update({ monitoring, metrics: monitoring ? state.metrics : new Map() });
}

export function publishTerminalResourceMetrics(metrics: TerminalResourceMetric[]) {
  update({ monitoring: state.monitoring, metrics: new Map(metrics.map((metric) => [metric.sessionId, metric])) });
}

/** The metric for one session while the monitor is on; null when it is off or no usable value exists. */
export function useTerminalResourceMetric(sessionId: string): TerminalResourceMetric | null {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  if (!snapshot.monitoring) return null;
  const metric = snapshot.metrics.get(sessionId);
  return metric?.available ? metric : null;
}

export function resetTerminalResourceStore() {
  state = { monitoring: false, metrics: new Map() };
  for (const listener of listeners) listener();
}

export function formatTerminalMemory(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return size.toFixed(size >= 10 ? 1 : 2) + " " + units[unitIndex];
}

export function terminalCpuLevel(cpuPercent: number | null): "hot" | "normal" | undefined {
  if (cpuPercent === null) return undefined;
  return cpuPercent > TERMINAL_CPU_HOT_PERCENT ? "hot" : "normal";
}
