import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalResourceSummary, terminalResourceSummaryTitle } from "../../src/features/terminal/TerminalResourceSummary";
import {
  formatCompactMemory,
  formatTerminalResourceAmount,
  publishTerminalResourceReport,
  resetTerminalResourceStore,
  setTerminalResourceMonitor,
  sumTerminalResourceMetrics,
  toTerminalResourceReport,
  type TerminalResourceMetric,
} from "../../src/features/terminal/terminalResourceStore";

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

const metric = (sessionId: string, memoryBytes: number, cpuPercent: number | null, available = true): TerminalResourceMetric =>
  ({ sessionId, available, processCount: 1, memoryBytes, cpuPercent });

beforeEach(() => resetTerminalResourceStore());
afterEach(() => {
  cleanup();
  resetTerminalResourceStore();
});

describe("terminal resource formatting", () => {
  it("formats memory compactly", () => {
    expect(formatCompactMemory(512)).toBe("512 B");
    expect(formatCompactMemory(1.5 * KB)).toBe("1.5 KB");
    expect(formatCompactMemory(412 * MB + 300 * KB)).toBe("412 MB");
    expect(formatCompactMemory(8.46 * MB)).toBe("8.5 MB");
    expect(formatCompactMemory(1.25 * GB)).toBe("1.3 GB");
    expect(formatCompactMemory(1023.9 * KB)).toBe("1.0 MB");
    expect(formatCompactMemory(Number.NaN)).toBe("0 B");
  });

  it("formats cpu and ram as one short line", () => {
    expect(formatTerminalResourceAmount({ cpuPercent: 3.4, memoryBytes: 412 * MB })).toBe("CPU 3% · RAM 412 MB");
    expect(formatTerminalResourceAmount({ cpuPercent: null, memoryBytes: 20 * MB })).toBe("CPU – · RAM 20 MB");
    expect(formatTerminalResourceAmount({ cpuPercent: 130, memoryBytes: 0 })).toBe("CPU 100% · RAM 0 B");
  });

  it("sums a group's usable metrics and needs every cpu sample", () => {
    expect(sumTerminalResourceMetrics([metric("a", 10 * MB, 1.5), metric("b", 5 * MB, 2), metric("c", 99 * MB, 50, false), undefined]))
      .toEqual({ sessionCount: 2, memoryBytes: 15 * MB, cpuPercent: 3.5 });
    expect(sumTerminalResourceMetrics([metric("a", 10 * MB, 1), metric("b", 5 * MB, null)]).cpuPercent).toBeNull();
    expect(sumTerminalResourceMetrics([])).toEqual({ sessionCount: 0, memoryBytes: 0, cpuPercent: null });
  });

  it("reads the backend reply and tolerates the old list shape", () => {
    const total = { sessionCount: 1, processCount: 2, memoryBytes: MB, cpuPercent: 1 };
    expect(toTerminalResourceReport({ sessions: [metric("a", MB, 1)], total })).toEqual({ sessions: [metric("a", MB, 1)], total });
    expect(toTerminalResourceReport([metric("a", MB, 1)])).toEqual({ sessions: [metric("a", MB, 1)], total: null });
    expect(toTerminalResourceReport(undefined)).toEqual({ sessions: [], total: null });
  });

  it("builds a tooltip with the total and the groups that have running terminals", () => {
    const title = terminalResourceSummaryTitle({ sessionCount: 3, processCount: 7, memoryBytes: 412 * MB, cpuPercent: 3 }, [
      { name: "Main", active: true, amount: { sessionCount: 2, memoryBytes: 300 * MB, cpuPercent: 2 } },
      { name: "Build", active: false, amount: { sessionCount: 1, memoryBytes: 12 * MB, cpuPercent: null } },
      { name: "Empty", active: false, amount: { sessionCount: 0, memoryBytes: 0, cpuPercent: null } },
    ]);
    expect(title.split("\n")).toEqual([
      "All yerminal terminals: CPU 3% · RAM 412 MB",
      "3 terminals, 7 processes (shells and their children)",
      "",
      "This workspace by group:",
      "▸ Main (active): CPU 2% · RAM 300 MB",
      "  Build: CPU – · RAM 12 MB",
      "",
      "CPU is a share of the whole machine.",
    ]);
  });
});

describe("TerminalResourceSummary", () => {
  const groups = [{ id: "g1", name: "Main", terminalIds: ["a", "b"] }, { id: "g2", name: "Build", terminalIds: ["c"] }];

  it("shows the all-terminals total while the monitor is on", () => {
    const { container } = render(<TerminalResourceSummary groups={groups} activeGroupId="g1" />);
    expect(container).toBeEmptyDOMElement();
    act(() => {
      setTerminalResourceMonitor(true);
      publishTerminalResourceReport({
        sessions: [metric("a", 100 * MB, 1), metric("b", 50 * MB, 1), metric("c", 12 * MB, 0)],
        total: { sessionCount: 4, processCount: 9, memoryBytes: 412 * MB, cpuPercent: 3.2 },
      });
    });
    const stat = screen.getByText("CPU 3% · RAM 412 MB");
    expect(stat).toHaveClass("ts-usage");
    expect(stat.getAttribute("title")).toContain("▸ Main (active): CPU 2% · RAM 150 MB");
    expect(stat.getAttribute("title")).toContain("  Build: CPU 0% · RAM 12 MB");
    act(() => setTerminalResourceMonitor(false));
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing without running terminals", () => {
    setTerminalResourceMonitor(true);
    publishTerminalResourceReport({ sessions: [], total: { sessionCount: 0, processCount: 0, memoryBytes: 0, cpuPercent: null } });
    const { container } = render(<TerminalResourceSummary groups={groups} activeGroupId="g1" />);
    expect(container).toBeEmptyDOMElement();
  });
});
