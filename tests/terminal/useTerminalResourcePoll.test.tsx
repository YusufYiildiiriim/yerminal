import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalResourceStat } from "../../src/features/terminal/TerminalResourceStat";
import { TerminalResourceSummary } from "../../src/features/terminal/TerminalResourceSummary";
import { resetTerminalResourceStore } from "../../src/features/terminal/terminalResourceStore";
import { TERMINAL_RESOURCE_POLL_MS, useTerminalResourcePoll } from "../../src/features/terminal/useTerminalResourcePoll";

const MB = 1024 * 1024;

beforeEach(() => {
  vi.useFakeTimers();
  resetTerminalResourceStore();
  tauri.invoke.mockReset();
  tauri.isTauri.mockReturnValue(true);
  tauri.invoke.mockResolvedValue({
    sessions: [{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 4 }],
    total: { sessionCount: 3, processCount: 5, memoryBytes: 412 * MB, cpuPercent: 3 },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetTerminalResourceStore();
});

describe("useTerminalResourcePoll", () => {
  it("polls the sessions and feeds the per-terminal stat and the total", async () => {
    render(<><TerminalResourceStat sessionId="one" /><TerminalResourceSummary groups={[{ id: "g", name: "Main", terminalIds: ["one", "two"] }]} activeGroupId="g" /></>);
    expect(screen.queryByText(/MB/)).toBeNull();
    renderHook(() => useTerminalResourcePoll(["one", "two"]));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(tauri.invoke).toHaveBeenCalledWith("terminal_resource_usage", { sessionIds: ["one", "two"] });
    expect(screen.getByText("15.0 MB · 4%")).toBeInTheDocument();
    expect(screen.getByText("CPU 3% · RAM 412 MB")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(TERMINAL_RESOURCE_POLL_MS); });
    expect(tauri.invoke).toHaveBeenCalledTimes(2);
  });

  it("does not poll without sessions and hides the stat after unmount", async () => {
    const empty = renderHook(() => useTerminalResourcePoll([]));
    await act(async () => { await vi.advanceTimersByTimeAsync(TERMINAL_RESOURCE_POLL_MS * 2); });
    expect(tauri.invoke).not.toHaveBeenCalled();
    empty.unmount();
    render(<TerminalResourceStat sessionId="one" />);
    const live = renderHook(() => useTerminalResourcePoll(["one"]));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/MB/)).toBeInTheDocument();
    live.unmount();
    expect(screen.queryByText(/MB/)).toBeNull();
  });
});
