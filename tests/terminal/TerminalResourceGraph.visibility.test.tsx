import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { TerminalResourceGraph } from "../../src/features/terminal/TerminalResourceGraph";

const terminals = [{ id: "one", name: "Shell one", shellLabel: "PowerShell" }];

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  tauri.invoke.mockReset();
  tauri.invoke.mockResolvedValue([]);
  setVisibility("visible");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility("visible");
});

describe("TerminalResourceGraph visibility", () => {
  it("stops sampling while hidden and samples once on resume", async () => {
    render(<TerminalResourceGraph enabled workspaceName="W" terminals={terminals} activeTerminalId="one" onFocusTerminal={vi.fn()} />);
    await advance(0);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);

    setVisibility("hidden");
    tauri.invoke.mockClear();
    await advance(10_000);
    expect(tauri.invoke).not.toHaveBeenCalled();

    setVisibility("visible");
    await advance(0);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);
  });
});

describe("TerminalResourceGraph keeps metrics across visibility changes", () => {
  it("keeps the last values and does not show Collecting metrics when the page becomes visible", async () => {
    tauri.invoke.mockResolvedValue([{ sessionId: "one", available: true, processCount: 1, memoryBytes: 2048, cpuPercent: 3 }]);
    render(<TerminalResourceGraph enabled workspaceName="W" terminals={terminals} activeTerminalId="one" onFocusTerminal={vi.fn()} />);
    await advance(0);
    // The card and the total line both show the value, so match the card.
    expect(screen.getByRole("button", { name: "Focus Shell one terminal" })).toHaveTextContent("2.00 KB");

    setVisibility("hidden");
    setVisibility("visible");
    expect(screen.queryByText("Collecting metrics…")).toBeNull();
    expect(screen.getByRole("button", { name: "Focus Shell one terminal" })).toHaveTextContent("2.00 KB");
  });
});
