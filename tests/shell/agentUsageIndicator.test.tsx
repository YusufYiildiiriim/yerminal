import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { AgentUsageIndicator } from "../../src/features/agent-usage/AgentUsageIndicator";

const now = Date.now();
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
function snapshotWith(claudeRemaining: number) {
  return {
    status: "ok",
    generatedAtMs: now,
    agents: [
      { id: "codex", name: "Codex CLI", supported: true, available: true, limitsSupported: true, limits: { primary: { remainingPercent: 90, windowMinutes: 300, resetsAtMs: now + 3600_000, ended: false }, secondary: null, observedAtMs: now }, planType: "plus", today: zero, week: zero, models: [], error: null },
      { id: "claude", name: "Claude Code", supported: true, available: true, limitsSupported: true, limits: { primary: { remainingPercent: claudeRemaining, windowMinutes: 300, resetsAtMs: now + 3600_000, ended: false }, secondary: null, observedAtMs: now }, planType: "max", today: zero, week: zero, models: [], error: null },
    ],
  };
}

beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => (command === "agent_usage_snapshot" ? snapshotWith(74) : undefined));
});
afterEach(cleanup);

describe("AgentUsageIndicator", () => {
  it("renders nothing while agent usage is off and never reads the logs", () => {
    const { container } = render(<AgentUsageIndicator enabled={false} />);
    expect(container.firstChild).toBeNull();
    expect(tauri.invoke).not.toHaveBeenCalledWith("agent_usage_snapshot", expect.anything());
    // The backend is only told that the setting is off.
    expect(tauri.invoke.mock.calls).toEqual([["configure_agent_usage", { enabled: false }]]);
  });

  it("shows the busiest agent's 5-hour percent with a small bar", async () => {
    const { container } = render(<AgentUsageIndicator enabled={true} />);
    expect(await screen.findByText("claude 26%")).toBeInTheDocument();
    const fill = container.querySelector(".agent-usage-indicator-fill") as HTMLElement;
    expect(fill.style.width).toBe("26%");
    expect(fill.closest(".agent-usage-indicator")?.classList.contains("is-hot")).toBe(false);
  });

  it("marks the bar as hot above 80 percent used", async () => {
    tauri.invoke.mockImplementation(async (command: string) => (command === "agent_usage_snapshot" ? snapshotWith(15) : undefined));
    const { container } = render(<AgentUsageIndicator enabled={true} />);
    expect(await screen.findByText("claude 85%")).toBeInTheDocument();
    expect(container.querySelector(".agent-usage-indicator")?.classList.contains("is-hot")).toBe(true);
  });

  it("opens a popover with the usage list and closes it with Escape", async () => {
    const user = userEvent.setup();
    render(<AgentUsageIndicator enabled={true} />);
    await user.click(await screen.findByRole("button", { name: /Agent usage/ }));
    const dialog = await screen.findByRole("dialog", { name: "Agent usage" });
    expect(dialog).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Claude Code usage" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull());
  });
});

describe("one usage poll", () => {
  it("runs a single poll interval while the popover is open", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(window, "setInterval");
    render(<AgentUsageIndicator enabled={true} />);
    await user.click(await screen.findByRole("button", { name: /Agent usage/ }));
    await screen.findByRole("region", { name: "Claude Code usage" });
    expect(spy.mock.calls.filter(([, ms]) => ms === 15_000)).toHaveLength(1);
    spy.mockRestore();
  });
});
