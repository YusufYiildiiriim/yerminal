import { useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { usePageVisible } from "../../shell/usePageVisible";
import { publishTerminalResourceReport, setTerminalResourceMonitor, toTerminalResourceReport } from "./terminalResourceStore";

export const TERMINAL_RESOURCE_POLL_MS = 2000;

/** The single poll behind the per-terminal stats and the all-terminals total: while mounted (and the page is visible) it turns the monitor on and publishes one report per tick. */
export function useTerminalResourcePoll(sessionIds: string[]) {
  const visible = usePageVisible();
  const sessionKey = sessionIds.join("|");

  useEffect(() => {
    setTerminalResourceMonitor(true);
    return () => setTerminalResourceMonitor(false);
  }, []);

  useEffect(() => {
    if (!visible || !sessionKey || !isTauri()) return;
    const ids = sessionKey.split("|");
    let mounted = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await invoke<unknown>("terminal_resource_usage", { sessionIds: ids });
        if (mounted) publishTerminalResourceReport(toTerminalResourceReport(result));
      } catch {
        // A failed sample keeps the last values; the next tick tries again.
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), TERMINAL_RESOURCE_POLL_MS);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [sessionKey, visible]);
}
