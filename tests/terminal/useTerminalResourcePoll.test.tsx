import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalResourceStat } from "../../src/features/terminal/TerminalResourceStat";
import { resetTerminalResourceStore } from "../../src/features/terminal/terminalResourceStore";
import { TERMINAL_RESOURCE_POLL_MS, useTerminalResourcePoll } from "../../src/features/terminal/useTerminalResourcePoll";

const MB = 1024 * 1024;

beforeEach(() => {
  vi.useFakeTimers();
  resetTerminalResourceStore();
  tauri.invoke.mockReset();
  tauri.isTauri.mockReturnValue(true);
  tauri.invoke.mockResolvedValue([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 15 * MB, cpuPercent: 4 }]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetTerminalResourceStore();
});

describe("useTerminalResourcePoll", () => {
  it("polls the sessions and feeds the per-terminal stat", async () => {
    render(<TerminalResourceStat sessionId="one" />);
    expect(screen.queryByText(/MB/)).toBeNull();
    renderHook(() => useTerminalResourcePoll(["one", "two"]));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(tauri.invoke).toHaveBeenCalledWith("terminal_resource_usage", { sessionIds: ["one", "two"] });
    expect(screen.getByText("15.0 MB · 4%")).toBeInTheDocument();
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
