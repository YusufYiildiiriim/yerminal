import type { AgentUsageSnapshot, LimitWindow } from "./agentUsageFormat";

/** The 5-hour limit window, in minutes, as the agents report it. */
const FIVE_HOUR_MINUTES = 300;

export interface BusiestLimit {
  id: string;
  name: string;
  /** Share of the 5-hour window already used, 0 to 100. */
  usedPercent: number;
}

/**
 * The agent that has used the most of its 5-hour limit, for the title bar indicator. Windows that have ended or have no
 * remaining value are skipped. Returns null when usage is off, missing, or no agent reports a 5-hour window.
 */
export function busiestFiveHourLimit(snapshot: AgentUsageSnapshot | null): BusiestLimit | null {
  if (!snapshot || snapshot.status !== "ok") return null;
  let busiest: BusiestLimit | null = null;
  for (const agent of snapshot.agents) {
    const limits = agent.limits;
    if (!limits) continue;
    const window = [limits.primary, limits.secondary].find((item): item is LimitWindow =>
      item !== null && item.windowMinutes === FIVE_HOUR_MINUTES && !item.ended && item.remainingPercent !== null);
    if (!window || window.remainingPercent === null) continue;
    const usedPercent = Math.round(100 - Math.min(100, Math.max(0, window.remainingPercent)));
    if (!busiest || usedPercent > busiest.usedPercent) busiest = { id: agent.id, name: agent.name, usedPercent };
  }
  return busiest;
}
