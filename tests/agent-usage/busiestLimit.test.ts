import { describe, expect, it } from "vitest";
import { busiestFiveHourLimit } from "../../src/features/agent-usage/busiestLimit";

const now = Date.UTC(2026, 10, 20, 12, 0, 0);
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

function agent(id: string, limits: unknown, extra: Record<string, unknown> = {}) {
  return {
    id, name: id, supported: true, available: true, limitsSupported: true, limits, planType: null,
    today: zero, week: zero, models: [], error: null, ...extra,
  };
}
function window(remainingPercent: number | null, windowMinutes = 300, ended = false) {
  return { remainingPercent, windowMinutes, resetsAtMs: now + 3600_000, ended };
}
function snapshot(agents: unknown[], status = "ok") {
  return { status, generatedAtMs: now, agents } as Parameters<typeof busiestFiveHourLimit>[0];
}

describe("busiestFiveHourLimit", () => {
  it("picks the agent with the most of its 5-hour window used and reports the used percent", () => {
    const result = busiestFiveHourLimit(snapshot([
      agent("codex", { primary: window(80), secondary: null, observedAtMs: now }),
      agent("claude", { primary: window(74), secondary: null, observedAtMs: now }),
    ]));
    expect(result).toEqual({ id: "claude", name: "claude", usedPercent: 26 });
  });

  it("finds the 5-hour window in either slot and ignores weekly-only windows", () => {
    const result = busiestFiveHourLimit(snapshot([
      agent("codex", { primary: window(40, 10080), secondary: window(90, 300), observedAtMs: now }),
      agent("claude", { primary: window(10, 10080), secondary: null, observedAtMs: now }),
    ]));
    expect(result?.id).toBe("codex");
    expect(result?.usedPercent).toBe(10);
  });

  it("skips ended windows, unknown remaining values and agents without limits", () => {
    expect(busiestFiveHourLimit(snapshot([
      agent("codex", { primary: window(5, 300, true), secondary: null, observedAtMs: now }),
      agent("claude", { primary: window(null), secondary: null, observedAtMs: now }),
      agent("agy", null, { limitsSupported: false }),
    ]))).toBeNull();
  });

  it("returns null when usage is disabled or missing", () => {
    expect(busiestFiveHourLimit(snapshot([], "disabled"))).toBeNull();
    expect(busiestFiveHourLimit(null)).toBeNull();
  });
});
