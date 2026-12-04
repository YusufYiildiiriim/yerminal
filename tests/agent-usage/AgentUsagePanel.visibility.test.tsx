import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AgentUsagePanel } from "../../src/features/agent-usage/AgentUsagePanel";

const disabledSnapshot = { status: "disabled", generatedAtMs: 0, agents: [] };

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
  tauri.invoke.mockResolvedValue(disabledSnapshot);
  setVisibility("visible");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility("visible");
});

describe("AgentUsagePanel visibility", () => {
  it("stops polling while the page is hidden", async () => {
    render(<AgentUsagePanel enabled />);
    await advance(0);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);

    setVisibility("hidden");
    tauri.invoke.mockClear();
    await advance(60_000);
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it("refreshes exactly once when the page becomes visible again", async () => {
    render(<AgentUsagePanel enabled />);
    await advance(0);
    setVisibility("hidden");
    tauri.invoke.mockClear();

    setVisibility("visible");
    await advance(0);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);

    await advance(15_000);
    expect(tauri.invoke).toHaveBeenCalledTimes(2);
  });
});
