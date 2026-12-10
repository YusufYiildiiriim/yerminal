import { useSyncExternalStore } from "react";

export type TerminalResourceMetric = { sessionId: string; available: boolean; processCount: number; memoryBytes: number; cpuPercent: number | null };
/** Every running yerminal terminal (all workspaces) as one process-tree total; CPU is a share of the whole machine. */
export type TerminalResourceTotal = { sessionCount: number; processCount: number; memoryBytes: number; cpuPercent: number | null };
export type TerminalResourceReport = { sessions: TerminalResourceMetric[]; total: TerminalResourceTotal | null };
export type TerminalResourceAmount = { memoryBytes: number; cpuPercent: number | null };

/** CPU above this share (percent) is drawn as a hot meter. */
export const TERMINAL_CPU_HOT_PERCENT = 80;

type StoreState = { monitoring: boolean; metrics: Map<string, TerminalResourceMetric>; total: TerminalResourceTotal | null };

// One store for the resource monitor: the terminals sidebar owns the single poll and publishes its results here,
// the sidebar rows, the group header total and pane headers read them. Nothing else polls.
let state: StoreState = { monitoring: false, metrics: new Map(), total: null };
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
  if (state.monitoring === monitoring && (monitoring || (state.metrics.size === 0 && state.total === null))) return;
  update(monitoring ? { ...state, monitoring } : { monitoring, metrics: new Map(), total: null });
}

export function publishTerminalResourceMetrics(metrics: TerminalResourceMetric[]) {
  update({ ...state, metrics: new Map(metrics.map((metric) => [metric.sessionId, metric])) });
}

export function publishTerminalResourceReport(report: TerminalResourceReport) {
  update({ monitoring: state.monitoring, metrics: new Map(report.sessions.map((metric) => [metric.sessionId, metric])), total: report.total });
}

/** Reads the `terminal_resource_usage` reply; an older bare per-session list (or anything else) yields no total. */
export function toTerminalResourceReport(value: unknown): TerminalResourceReport {
  if (Array.isArray(value)) return { sessions: value as TerminalResourceMetric[], total: null };
  if (!value || typeof value !== "object") return { sessions: [], total: null };
  const { sessions, total } = value as Partial<TerminalResourceReport>;
  return { sessions: Array.isArray(sessions) ? sessions : [], total: total && typeof total === "object" ? total : null };
}

/** The metric for one session while the monitor is on; null when it is off or no usable value exists. */
export function useTerminalResourceMetric(sessionId: string): TerminalResourceMetric | null {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  if (!snapshot.monitoring) return null;
  const metric = snapshot.metrics.get(sessionId);
  return metric?.available ? metric : null;
}

/** The all-terminals total and the per-session metrics while the monitor is on; null when it is off or no total exists. */
export function useTerminalResourceTotal(): { total: TerminalResourceTotal; metrics: ReadonlyMap<string, TerminalResourceMetric> } | null {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  if (!snapshot.monitoring || !snapshot.total) return null;
  return { total: snapshot.total, metrics: snapshot.metrics };
}

export function resetTerminalResourceStore() {
  state = { monitoring: false, metrics: new Map(), total: null };
  for (const listener of listeners) listener();
}

/** Sums the usable metrics of some sessions (a group). CPU is null when any of them has no CPU sample yet. */
export function sumTerminalResourceMetrics(metrics: Iterable<TerminalResourceMetric | null | undefined>): TerminalResourceAmount & { sessionCount: number } {
  let sessionCount = 0;
  let memoryBytes = 0;
  let cpuPercent: number | null = 0;
  for (const metric of metrics) {
    if (!metric?.available) continue;
    sessionCount += 1;
    memoryBytes += metric.memoryBytes;
    cpuPercent = cpuPercent === null || metric.cpuPercent === null ? null : cpuPercent + metric.cpuPercent;
  }
  return { sessionCount, memoryBytes, cpuPercent: sessionCount === 0 ? null : cpuPercent };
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

/** Short memory for the header: whole numbers from 10 up ("412 MB"), one decimal below ("1.5 GB"). */
export function formatCompactMemory(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0)) + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unitIndex = 0;
  // 1023.5 rolls over so the rounded value never reads "1024 KB".
  while (size >= 1023.5 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  const text = size >= 10 ? Math.round(size).toString() : size.toFixed(1);
  return text + " " + units[unitIndex];
}

/** "CPU 3% · RAM 412 MB"; CPU shows a dash until two samples exist. */
export function formatTerminalResourceAmount({ cpuPercent, memoryBytes }: TerminalResourceAmount): string {
  const cpu = cpuPercent === null || !Number.isFinite(cpuPercent) ? "–" : `${Math.round(Math.min(100, Math.max(0, cpuPercent)))}%`;
  return `CPU ${cpu} · RAM ${formatCompactMemory(memoryBytes)}`;
}

export function terminalCpuLevel(cpuPercent: number | null): "hot" | "normal" | undefined {
  if (cpuPercent === null) return undefined;
  return cpuPercent > TERMINAL_CPU_HOT_PERCENT ? "hot" : "normal";
}
