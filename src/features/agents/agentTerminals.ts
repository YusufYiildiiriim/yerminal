import { displayPath } from "../terminal/displayPath";
import { buildTerminalLayout } from "../terminal/terminalLayoutTree";
import type { TerminalGroup } from "../terminal/terminalWorkspaceActions";
import type { ShellKind, TerminalSession, TerminalWorkspace } from "../terminal/terminalTypes";
import { syncTerminalGroups } from "../terminal/terminalWorkspaceState";

export type AgentStatus = "running" | "waiting" | "reported" | "exited";
export type AgentSpawned = { id: string; parentId: string; name: string; profileId: string; workingDirectory: string | null };
export type AgentStatusEvent = { id: string; status: AgentStatus; report?: string };

export const AGENT_STATUSES: readonly AgentStatus[] = ["running", "waiting", "reported", "exited"];
const GROUP_PREFIX = "agents-group-";

export function agentGroupId(parentId: string): string {
  return GROUP_PREFIX + parentId;
}

/** True for a payload from the backend that has every field the UI needs. */
export function isAgentSpawned(value: unknown): value is AgentSpawned {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return ["id", "parentId", "name", "profileId"].every((key) => typeof record[key] === "string" && (record[key] as string).length > 0)
    && (typeof record.workingDirectory === "string" || record.workingDirectory === null || record.workingDirectory === undefined);
}

export function isAgentStatusEvent(value: unknown): value is AgentStatusEvent {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && AGENT_STATUSES.includes(record.status as AgentStatus) && (record.report === undefined || typeof record.report === "string");
}

function uniqueGroupName(base: string, groups: readonly TerminalGroup[], ownId: string): string {
  const taken = new Set(groups.filter((group) => group.id !== ownId).map((group) => group.name.trim().toLocaleLowerCase()));
  let name = base;
  let suffix = 2;
  while (taken.has(name.toLocaleLowerCase())) name = `${base} (${suffix++})`;
  return name;
}

/** The terminal row a spawned sub-agent gets. It never takes focus when it opens. */
export function agentTerminalSession(spawn: AgentSpawned, now: number): TerminalSession {
  const shell: ShellKind = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows") ? "powershell" : "bash";
  return {
    id: spawn.id,
    name: spawn.name,
    shell,
    shellLabel: spawn.profileId,
    profileId: spawn.profileId,
    workingDirectory: displayPath(spawn.workingDirectory ?? null),
    exited: false,
    focusOnStart: false,
    openedAt: now,
    parentId: spawn.parentId,
    agentStatus: "running",
  };
}

/**
 * Puts a spawned sub-agent into the "Agents · <parent name>" group of the parent's workspace (the group is created
 * on the first sub-agent). The active group, the active terminal and the layout focus stay as they were.
 * Returns the workspaces unchanged when the id is already placed.
 */
export function placeAgentTerminal(workspaces: TerminalWorkspace[], activeWorkspaceId: string, spawn: AgentSpawned, parentName: string): TerminalWorkspace[] {
  if (workspaces.some((workspace) => workspace.terminalIds.includes(spawn.id))) return workspaces;
  const owner = workspaces.find((workspace) => workspace.terminalIds.includes(spawn.parentId))
    ?? workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];
  if (!owner) return workspaces;
  const groupId = agentGroupId(spawn.parentId);
  const existing = owner.groups.find((group) => group.id === groupId);
  const terminalIds = [...(existing?.terminalIds ?? []), spawn.id];
  const group: TerminalGroup = {
    id: groupId,
    name: existing?.name ?? uniqueGroupName(`Agents · ${parentName}`, owner.groups, groupId),
    terminalIds,
    activeTerminalId: existing?.activeTerminalId ?? spawn.id,
    layout: buildTerminalLayout(terminalIds),
  };
  const groups = existing ? owner.groups.map((item) => item.id === groupId ? group : item) : [...owner.groups, group];
  return workspaces.map((workspace) => workspace.id === owner.id ? syncTerminalGroups(workspace, groups, workspace.activeGroupId) : workspace);
}

/** Adds the spawned terminal row once; a repeated event for the same id changes nothing. */
export function addAgentTerminal(terminals: TerminalSession[], spawn: AgentSpawned, now: number): TerminalSession[] {
  return terminals.some((terminal) => terminal.id === spawn.id) ? terminals : [...terminals, agentTerminalSession(spawn, now)];
}

/** Applies an agent-status event to the terminal rows. "exited" also marks the terminal itself as exited. */
export function applyAgentStatus(terminals: TerminalSession[], event: AgentStatusEvent): TerminalSession[] {
  const target = terminals.find((terminal) => terminal.id === event.id);
  if (!target || target.parentId === undefined) return terminals;
  return terminals.map((terminal) => terminal.id !== event.id ? terminal : {
    ...terminal,
    agentStatus: event.status,
    ...(event.report !== undefined ? { agentReport: event.report } : {}),
    ...(event.status === "exited" ? { exited: true } : {}),
  });
}

/** Sub-agents of one parent that are still alive. */
export function liveAgentChildren(terminals: readonly TerminalSession[], parentId: string): TerminalSession[] {
  return terminals.filter((terminal) => terminal.parentId === parentId && !terminal.exited && terminal.agentStatus !== "exited");
}

/** The extra sentence for the close dialog of a terminal that has live sub-agents ("" when none). */
export function agentChildrenCloseNote(terminals: readonly TerminalSession[], parentId: string): string {
  const count = liveAgentChildren(terminals, parentId).length;
  if (count === 0) return "";
  return ` Its ${count} sub-agent${count === 1 ? "" : "s"} will keep running.`;
}

/** Sidebar order of a group's terminals: each sub-agent follows its parent when the parent is in the same list. */
export function orderWithChildren(members: readonly TerminalSession[]): TerminalSession[] {
  const ids = new Set(members.map((terminal) => terminal.id));
  const children = new Map<string, TerminalSession[]>();
  for (const terminal of members) {
    if (terminal.parentId && ids.has(terminal.parentId)) children.set(terminal.parentId, [...(children.get(terminal.parentId) ?? []), terminal]);
  }
  const ordered: TerminalSession[] = [];
  for (const terminal of members) {
    if (terminal.parentId && ids.has(terminal.parentId)) continue;
    ordered.push(terminal, ...(children.get(terminal.id) ?? []));
  }
  return ordered;
}

/** The dot state of a sidebar row; sub-agents show their reported status, other terminals keep their own rule. */
export function agentDotStatus(terminal: TerminalSession): AgentStatus | null {
  if (terminal.parentId === undefined) return null;
  if (terminal.exited) return "exited";
  return terminal.agentStatus ?? "running";
}

/**
 * Terminals as the saved-session snapshot should see them: sub-agents are marked exited so they are not saved and
 * never restart with their task after an app restart.
 */
export function withAgentsExited<T extends { exited: boolean; parentId?: string }>(terminals: readonly T[]): T[] {
  return terminals.map((terminal) => terminal.parentId !== undefined && !terminal.exited ? { ...terminal, exited: true } : terminal);
}
