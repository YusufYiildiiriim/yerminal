import { formatTerminalMemory, useTerminalResourceMetric } from "./terminalResourceStore";

/** Compact "memory · cpu" stat for a terminal row or pane header. Renders nothing while the monitor is off. */
export function TerminalResourceStat({ sessionId }: { sessionId: string }) {
  const metric = useTerminalResourceMetric(sessionId);
  if (!metric) return null;
  const memory = formatTerminalMemory(metric.memoryBytes);
  const text = metric.cpuPercent === null ? memory : `${memory} · ${Math.round(metric.cpuPercent)}%`;
  return <span className="terminal-resource-stat" title="Memory and CPU of this terminal's processes">{text}</span>;
}
