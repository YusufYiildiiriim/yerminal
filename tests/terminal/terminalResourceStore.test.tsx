import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalResourceStat } from "../../src/features/terminal/TerminalResourceStat";
import { publishTerminalResourceMetrics, resetTerminalResourceStore, setTerminalResourceMonitor } from "../../src/features/terminal/terminalResourceStore";

type Metric = { sessionId: string; available: boolean; processCount: number; memoryBytes: number; cpuPercent: number | null };
const MB = 1024 * 1024;

const terminals = [
  { id: "one", name: "Shell one", shellLabel: "PowerShell" },
  { id: "two", name: "Shell two", shellLabel: "PowerShell" },
];

beforeEach(() => {
  resetTerminalResourceStore();
  tauri.invoke.mockReset();
  tauri.isTauri.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  resetTerminalResourceStore();
});

describe("TerminalResourceStat", () => {
  it("shows nothing while the monitor is off, even when metrics were published", () => {
    publishTerminalResourceMetrics([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 12.3 }]);
    render(<TerminalResourceStat sessionId="one" />);
    expect(screen.queryByText(/MB/)).toBeNull();
  });

  it("shows memory and cpu for the session while the monitor is on", () => {
    setTerminalResourceMonitor(true);
    publishTerminalResourceMetrics([
      { sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 12.3 },
      { sessionId: "two", available: true, processCount: 1, memoryBytes: 512, cpuPercent: 0 },
    ]);
    render(<TerminalResourceStat sessionId="one" />);
    expect(screen.getByText("15.0 MB · 12%")).toBeInTheDocument();
  });

  it("renders nothing for a session without a usable metric", () => {
    setTerminalResourceMonitor(true);
    publishTerminalResourceMetrics([{ sessionId: "one", available: false, processCount: 0, memoryBytes: 0, cpuPercent: null }]);
    const { container } = render(<TerminalResourceStat sessionId="one" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("clears the stored metrics when the monitor is turned off", () => {
    setTerminalResourceMonitor(true);
    publishTerminalResourceMetrics([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 1 }]);
    const { container } = render(<TerminalResourceStat sessionId="one" />);
    expect(container).not.toBeEmptyDOMElement();
    act(() => setTerminalResourceMonitor(false));
    expect(container).toBeEmptyDOMElement();
  });
});

