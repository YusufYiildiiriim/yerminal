import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TerminalSession } from "../terminal/terminalTypes";
import type { TerminalWorkspaceState } from "../terminal/terminalWorkspaceState";
import { addAgentTerminal, agentSubtreeIds, applyAgentStatus, isAgentClosed, dissolveLegacyAgentGroups, hasLegacyAgentGroups, isAgentSpawned, isAgentStatusEvent, placeAgentTerminal } from "./agentTerminals";

type Args = {
  terminalsRef: MutableRefObject<TerminalSession[]>;
  setTerminals: Dispatch<SetStateAction<TerminalSession[]>>;
  setTerminalWorkspaceState: Dispatch<SetStateAction<TerminalWorkspaceState>>;
  terminalWorkspaceState: TerminalWorkspaceState;
  /** Drops a closed terminal's row the way the user's close does. */
  forgetTerminal: (id: string) => void;
};

/**
 * Listens for the backend's sub-agent events: agent-spawned adds a terminal row under its parent in the parent's group
 * (the pane starts the agent with the same id and does not take focus), agent-status updates its status dot, agent-closed (agent_close; the backend already closed the session) drops its row.
 */
export function useAgentTerminals({ terminalsRef, setTerminals, setTerminalWorkspaceState, terminalWorkspaceState, forgetTerminal }: Args) {
  const refs = useRef({ terminalsRef, setTerminals, setTerminalWorkspaceState, forgetTerminal });
  refs.current = { terminalsRef, setTerminals, setTerminalWorkspaceState, forgetTerminal };
  // Older builds kept sub-agents in a separate "Agents · <parent>" group. Such a group can survive in memory (a running
  // session or a hot reload), not only on disk, so dissolve it whenever it shows up and list its rows under the parent.
  const hasLegacyGroups = hasLegacyAgentGroups(terminalWorkspaceState.workspaces);
  useEffect(() => {
    if (!hasLegacyGroups) return;
    const live = refs.current.terminalsRef.current;
    refs.current.setTerminalWorkspaceState((current) => hasLegacyAgentGroups(current.workspaces)
      ? { ...current, workspaces: current.workspaces.map((workspace) => dissolveLegacyAgentGroups(workspace, live)) }
      : current);
  }, [hasLegacyGroups]);
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const stops: Array<() => void> = [];
    const keep = (stop: () => void) => { if (cancelled) stop(); else stops.push(stop); };
    void listen<unknown>("agent-spawned", ({ payload }) => {
      if (!isAgentSpawned(payload)) return;
      const spawn = { ...payload, workingDirectory: payload.workingDirectory ?? null };
      const { terminalsRef: live, setTerminals: setRows, setTerminalWorkspaceState: setState } = refs.current;
      if (live.current.some((terminal) => terminal.id === spawn.id)) return;
      const parentName = live.current.find((terminal) => terminal.id === spawn.parentId)?.name;
      // Keep the ref in step now so a quick agent-status for this id finds the row before React re-renders.
      live.current = addAgentTerminal(live.current, spawn, Date.now(), parentName);
      setRows((current) => addAgentTerminal(current, spawn, Date.now(), parentName));
      setState((current) => ({ ...current, workspaces: placeAgentTerminal(current.workspaces, current.activeId, spawn) }));
    }).then(keep).catch((error: unknown) => console.warn("Could not listen for sub-agents:", error));
    void listen<unknown>("agent-status", ({ payload }) => {
      if (!isAgentStatusEvent(payload)) return;
      refs.current.terminalsRef.current = applyAgentStatus(refs.current.terminalsRef.current, payload);
      refs.current.setTerminals((current) => applyAgentStatus(current, payload));
    }).then(keep).catch((error: unknown) => console.warn("Could not listen for sub-agent status:", error));
    void listen<unknown>("agent-closed", ({ payload }) => {
      if (!isAgentClosed(payload)) return;
      // The closed sub-agent and every sub-agent below it leave the view together.
      const { terminalsRef: live, forgetTerminal: forget } = refs.current;
      const subtree = agentSubtreeIds(live.current, payload.id);
      for (const id of subtree.length > 0 ? subtree : [payload.id]) forget(id);
    }).then(keep).catch((error: unknown) => console.warn("Could not listen for closed sub-agents:", error));
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, []);
}
