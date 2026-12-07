import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { usePageVisible } from "../../shell/usePageVisible";
import { formatTerminalMemory, publishTerminalResourceMetrics, setTerminalResourceMonitor, terminalCpuLevel, type TerminalResourceMetric } from "./terminalResourceStore";
import "./terminal-resource-graph.css";

type TerminalSummary = { id: string; name: string; shellLabel: string };
type TerminalResourceGraphProps = { enabled: boolean; workspaceName: string; terminals: TerminalSummary[]; activeTerminalId: string | null; onFocusTerminal: (terminalId: string) => void };

// Flat usage strip below the terminal panes: one cell per terminal with a
// neutral CPU meter and "memory · cpu" text. Clicking a cell focuses the terminal.
export function TerminalResourceGraph({ enabled, workspaceName, terminals, activeTerminalId, onFocusTerminal }: TerminalResourceGraphProps) {
  const sessionKey = terminals.map((terminal) => terminal.id).join("|");
  const sessionIds = sessionKey ? sessionKey.split("|") : [];
  const [metrics, setMetrics] = useState<TerminalResourceMetric[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visible = usePageVisible();

  // The strip is the only poll; the sidebar rows and pane headers read its results from the shared store.
  useEffect(() => {
    setTerminalResourceMonitor(enabled);
    return () => setTerminalResourceMonitor(false);
  }, [enabled]);

  // Resets only when the monitored set changes; a visibility change keeps the last values.
  useEffect(() => {
    setMetrics([]);
    setLoading(enabled && sessionIds.length > 0);
    setError(null);
    if (!enabled || sessionIds.length === 0) setLoading(false);
  }, [enabled, sessionKey]);

  useEffect(() => {
    if (!visible || !enabled || sessionIds.length === 0) return;
    if (!isTauri()) {
      setError("Terminal resource monitoring is available in the desktop app.");
      setLoading(false);
      return;
    }
    let mounted = true;
    let inFlight = false;
    let requestId = 0;

    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      const currentRequest = ++requestId;
      try {
        const result = await invoke<TerminalResourceMetric[]>("terminal_resource_usage", { sessionIds });
        if (mounted && currentRequest === requestId) {
          setMetrics(result);
          publishTerminalResourceMetrics(result);
          setError(null);
          setLoading(false);
        }
      } catch (reason) {
        if (mounted && currentRequest === requestId) {
          setError(String(reason));
          setLoading(false);
        }
      } finally {
        inFlight = false;
      }
    };

    void refresh();
    const interval = window.setInterval(() => void refresh(), 1500);
    return () => {
      mounted = false;
      requestId += 1;
      window.clearInterval(interval);
    };
  }, [enabled, sessionKey, visible]);

  const metricBySession = new Map(metrics.map((metric) => [metric.sessionId, metric]));
  const usable = metrics.filter((metric) => metric.available);
  const totalMemory = usable.reduce((sum, metric) => sum + metric.memoryBytes, 0);
  const cpuValues = usable.map((metric) => metric.cpuPercent).filter((value): value is number => value !== null);
  const totalCpu = cpuValues.reduce((sum, value) => sum + value, 0);
  const totalProcesses = usable.reduce((sum, metric) => sum + metric.processCount, 0);

  return <section className="terminal-resource-strip" aria-label="Terminal resource usage">
    <div className="terminal-resource-head">
      <span className="terminal-resource-title">Resource usage · {workspaceName}</span>
      {usable.length > 0 && <span className="terminal-resource-total">Total {formatTerminalMemory(totalMemory)} · {Math.round(totalCpu)}% · {totalProcesses} {totalProcesses === 1 ? "process" : "processes"}</span>}
    </div>
    {error && <div className="terminal-resource-error" role="alert">{error}</div>}
    {terminals.length === 0 ? <div className="terminal-resource-empty">No terminal sessions in this workspace</div> : <div className="terminal-resource-list" aria-live="polite">
      {terminals.map((terminal) => {
        const metric = metricBySession.get(terminal.id);
        const available = metric?.available ?? false;
        const cpu = metric?.cpuPercent ?? null;
        const value = available && metric
          ? formatTerminalMemory(metric.memoryBytes) + " · " + (cpu === null ? "Measuring…" : cpu.toFixed(1) + "%") + " · " + metric.processCount + " proc"
          : metric ? "Process ended" : loading ? "Collecting metrics…" : "Unavailable";
        return <button className={"terminal-resource-card" + (terminal.id === activeTerminalId ? " active" : "")} key={terminal.id} type="button" title={`Focus ${terminal.name}`} aria-pressed={terminal.id === activeTerminalId} aria-label={`Focus ${terminal.name} terminal`} onClick={() => onFocusTerminal(terminal.id)}>
          <span className="terminal-resource-terminal-name">{terminal.name}</span>
          <span className="terminal-resource-value" data-level={terminalCpuLevel(cpu)}>{value}</span>
          <span className="terminal-resource-meter" aria-hidden="true"><span data-level={terminalCpuLevel(cpu)} style={{ width: `${Math.min(100, Math.max(0, cpu ?? 0))}%` }} /></span>
        </button>;
      })}
    </div>}
  </section>;
}
