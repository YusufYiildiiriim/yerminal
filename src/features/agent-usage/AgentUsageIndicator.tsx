import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AgentUsagePopover } from "./AgentUsagePopover";
import { useAgentUsagePoll } from "./useAgentUsagePoll";
import { busiestFiveHourLimit } from "./busiestLimit";
import "./agent-usage-titlebar.css";

/** Popover width (px); keep in step with `.agent-usage-popover` in agent-usage-titlebar.css. */
const POPOVER_WIDTH = 420;
const EDGE_GAP = 8;

/**
 * Title bar indicator: the busiest agent's 5-hour limit as a percent used, with a small bar. A click opens the full usage
 * list in a popover. Renders nothing while agent usage is off.
 */
export function AgentUsageIndicator({ enabled }: { enabled: boolean }) {
  // One poll for the whole control: the popover list receives this state instead of polling again.
  const usage = useAgentUsagePoll(enabled, enabled);
  const { snapshot } = usage;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; host: HTMLElement } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const busiest = busiestFiveHourLimit(snapshot);

  // Under the trigger, right-aligned, kept inside the viewport. Re-measured when the window is resized.
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const maxLeft = window.innerWidth - POPOVER_WIDTH - EDGE_GAP;
      const left = Math.max(EDGE_GAP, Math.min(rect.right - POPOVER_WIDTH, maxLeft));
      const host = trigger.closest<HTMLElement>(".app-shell") ?? document.body;
      setPlace({ top: rect.bottom + 6, left, host });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (triggerRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!enabled) return null;
  const hot = busiest !== null && busiest.usedPercent > 80;
  return <>
    <button ref={triggerRef} type="button" className={`agent-usage-indicator${hot ? " is-hot" : ""}`} aria-label="Agent usage" aria-haspopup="dialog" aria-expanded={open} title="Agent usage" onClick={() => setOpen((value) => !value)}>
      <svg className="agent-usage-indicator-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 18a8 8 0 1 1 16 0M12 18l4-5" /></svg>
      <span>{busiest ? `${busiest.id} ${busiest.usedPercent}%` : "usage"}</span>
      {busiest && <span className="agent-usage-indicator-bar" aria-hidden="true"><span className="agent-usage-indicator-fill" style={{ width: `${busiest.usedPercent}%` }} /></span>}
    </button>
    {open && place && createPortal(
      <div ref={popoverRef} className="agent-usage-popover" role="dialog" aria-label="Agent usage" style={{ top: place.top, left: place.left }}>
        <AgentUsagePopover usage={usage} busiestId={busiest?.id ?? null} />
      </div>,
      place.host,
    )}
  </>;
}
