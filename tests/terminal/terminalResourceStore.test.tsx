import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalResourceGraph } from "../../src/features/terminal/TerminalResourceGraph";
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

describe("TerminalResourceGraph shares its poll", () => {
  it("one poll tick makes exactly one invoke, however many consumers read the store", async () => {
    vi.useFakeTimers();
    try {
      tauri.invoke.mockResolvedValue([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 12.3 }]);
      render(<>
        <TerminalResourceGraph enabled workspaceName="Workspace 1" terminals={terminals} activeTerminalId="one" onFocusTerminal={vi.fn()} />
        <TerminalResourceStat sessionId="one" />
        <TerminalResourceStat sessionId="two" />
        <TerminalResourceStat sessionId="one" />
      </>);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getAllByText("15.0 MB · 12%")).toHaveLength(2);
      expect(tauri.invoke).toHaveBeenCalledTimes(1);

      for (let tick = 1; tick <= 3; tick++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
        expect(tauri.invoke).toHaveBeenCalledTimes(1 + tick);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns the monitor off in the store when the graph unmounts", async () => {
    tauri.invoke.mockResolvedValue([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 12.3 }]);
    const view = render(<>
      <TerminalResourceGraph enabled workspaceName="Workspace 1" terminals={terminals} activeTerminalId="one" onFocusTerminal={vi.fn()} />
      <TerminalResourceStat sessionId="one" />
    </>);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("15.0 MB · 12%")).toBeInTheDocument();
    view.rerender(<TerminalResourceStat sessionId="one" />);
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe("TerminalResourceGraph strip", () => {
  it("shows a total line and marks cpu above 80 percent as hot", async () => {
    tauri.invoke.mockResolvedValue([
      { sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 85 },
      { sessionId: "two", available: true, processCount: 1, memoryBytes: 512, cpuPercent: 4 },
    ]);
    const { container } = render(<TerminalResourceGraph enabled workspaceName="Workspace 1" terminals={terminals} activeTerminalId="one" onFocusTerminal={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("Total 15.0 MB · 89% · 2 processes")).toBeInTheDocument();
    const fills = container.querySelectorAll<HTMLElement>(".terminal-resource-meter > span");
    expect(fills[0].dataset.level).toBe("hot");
    expect(fills[1].dataset.level).toBe("normal");
  });
});
