import { formatTerminalResourceAmount, sumTerminalResourceMetrics, useTerminalResourceTotal } from "./terminalResourceStore";

type SummaryGroup = { id: string; name: string; terminalIds: string[] };

/** Tooltip text: the all-terminals total, then each group of the shown workspace with the active one marked. */
export function terminalResourceSummaryTitle(
  total: { sessionCount: number; processCount: number; memoryBytes: number; cpuPercent: number | null },
  groups: Array<{ name: string; active: boolean; amount: ReturnType<typeof sumTerminalResourceMetrics> }>,
): string {
  const lines = [
    `All yerminal terminals: ${formatTerminalResourceAmount(total)}`,
    `${total.sessionCount} ${total.sessionCount === 1 ? "terminal" : "terminals"}, ${total.processCount} ${total.processCount === 1 ? "process" : "processes"} (shells and their children)`,
  ];
  const measured = groups.filter((group) => group.amount.sessionCount > 0);
  if (measured.length > 0) {
    lines.push("", "This workspace by group:");
    for (const group of measured) lines.push(`${group.active ? "▸ " : "  "}${group.name}${group.active ? " (active)" : ""}: ${formatTerminalResourceAmount(group.amount)}`);
  }
  lines.push("", "CPU is a share of the whole machine.");
  return lines.join("\n");
}

/** Compact "CPU 3% · RAM 412 MB" for every running yerminal terminal; renders nothing while the monitor is off. */
export function TerminalResourceSummary({ groups, activeGroupId }: { groups: SummaryGroup[]; activeGroupId: string | undefined }) {
  const usage = useTerminalResourceTotal();
  if (!usage || usage.total.sessionCount === 0) return null;
  const title = terminalResourceSummaryTitle(usage.total, groups.map((group) => ({
    name: group.name,
    active: group.id === activeGroupId,
    amount: sumTerminalResourceMetrics(group.terminalIds.map((id) => usage.metrics.get(id))),
  })));
  return <span className="ts-usage" title={title}>{formatTerminalResourceAmount(usage.total)}</span>;
}
