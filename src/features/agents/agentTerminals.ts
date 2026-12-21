import { displayPath } from "../terminal/displayPath";
import { removeTerminal } from "../terminal/terminalLayoutTree";
import type { LayoutNode, ShellKind, TerminalSession, TerminalWorkspace } from "../terminal/terminalTypes";
import { LEGACY_AGENT_GROUP_PREFIX, syncTerminalGroups } from "../terminal/terminalWorkspaceState";
import { createInitialTerminalGroups, type TerminalGroup } from "../terminal/terminalWorkspaceActions";

export type AgentStatus = "running" | "waiting" | "reported" | "exited";
export type AgentSpawned = { id: string; parentId: string; name: string; profileId: string; workingDirectory: string | null };
export type AgentStatusEvent = { id: string; status: AgentStatus; report?: string };

export const AGENT_STATUSES: readonly AgentStatus[] = ["running", "waiting", "reported", "exited"];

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

/** The agent-closed payload: the sub-agent whose terminal the backend closed through agent_close. */
export function isAgentClosed(value: unknown): value is { id: string } {
  return !!value && typeof value === "object" && typeof (value as Record<string, unknown>).id === "string";
}

/** The terminal row a spawned sub-agent gets. It never takes focus when it opens. */
export function agentTerminalSession(spawn: AgentSpawned, now: number, parentName?: string): TerminalSession {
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
    ...(parentName ? { parentName } : {}),
    agentStatus: "running",
  };
}

const isLegacyAgentGroup = (group: TerminalGroup) => group.id.startsWith(LEGACY_AGENT_GROUP_PREFIX);

/** True when a workspace still holds a separate "Agents · <parent>" group from an older build. */
export function hasLegacyAgentGroups(workspaces: TerminalWorkspace[]): boolean {
  return workspaces.some((workspace) => workspace.groups.some(isLegacyAgentGroup));
}

/**
 * Dissolves the separate "Agents · <parent>" groups older builds created, wherever the state came from (disk, a running
 * session, a hot reload). Each terminal in such a group joins the group of its nearest ancestor outside those groups
 * (the group id names the parent when the row has no link), else the active group. Only the terminal lists change:
 * layouts stay as they are. Returns the workspace unchanged when it has no such group.
 */
export function dissolveLegacyAgentGroups(workspace: TerminalWorkspace, terminals: TerminalSession[]): TerminalWorkspace {
  if (!workspace.groups.some(isLegacyAgentGroup)) return workspace;
  const legacy = workspace.groups.filter(isLegacyAgentGroup);
  let groups = workspace.groups.filter((group) => !isLegacyAgentGroup(group));
  if (groups.length === 0) groups = createInitialTerminalGroups().groups;
  const parentOf = new Map(terminals.map((item) => [item.id, item.parentId]));
  const fallback = groups.find((group) => group.id === workspace.activeGroupId) ?? groups[0];
  const homeOf = (id: string, groupParent: string) => {
    const seen = new Set<string>([id]);
    for (let current: string | undefined = parentOf.get(id) ?? groupParent; current && !seen.has(current); current = parentOf.get(current)) {
      const home = groups.find((group) => group.terminalIds.includes(current));
      if (home) return home.id;
      seen.add(current);
    }
    return fallback.id;
  };
  const moves = new Map<string, string[]>();
  let activeGroupId = workspace.activeGroupId;
  for (const group of legacy) {
    const groupParent = group.id.slice(LEGACY_AGENT_GROUP_PREFIX.length);
    for (const id of group.terminalIds) {
      if (groups.some((item) => item.terminalIds.includes(id))) continue;
      const home = homeOf(id, groupParent);
      moves.set(home, [...(moves.get(home) ?? []), id]);
      if (activeGroupId === group.id) activeGroupId = home;
    }
  }
  groups = groups.map((group) => moves.has(group.id) ? { ...group, terminalIds: [...group.terminalIds, ...(moves.get(group.id) ?? [])] } : group);
  if (!groups.some((group) => group.id === activeGroupId)) activeGroupId = fallback.id;
  return syncTerminalGroups(workspace, groups, activeGroupId);
}

/**
 * After a terminal moves to another group, its sub-agents (and theirs) follow it, so they stay listed under it.
 * They only join the target group's terminal list: its layout and focus are untouched. Returns the state unchanged when
 * nothing has to move.
 */
export function moveAgentChildrenWithParent<T extends { groups: TerminalGroup[] }>(state: T, parentId: string, terminals: TerminalSession[]): T {
  const target = state.groups.find((group) => group.terminalIds.includes(parentId));
  if (!target) return state;
  const parentOf = new Map(terminals.map((item) => [item.id, item.parentId]));
  const descends = (id: string) => {
    const seen = new Set<string>();
    for (let current = parentOf.get(id); current && !seen.has(current); current = parentOf.get(current)) {
      if (current === parentId) return true;
      seen.add(current);
    }
    return false;
  };
  const moving = terminals.map((item) => item.id).filter((id) => descends(id) && !target.terminalIds.includes(id)
    && state.groups.some((group) => group.terminalIds.includes(id)));
  if (moving.length === 0) return state;
  const groups = state.groups.map((group) => {
    if (group.id === target.id) return { ...group, terminalIds: [...group.terminalIds, ...moving] };
    if (!moving.some((id) => group.terminalIds.includes(id))) return group;
    const terminalIds = group.terminalIds.filter((id) => !moving.includes(id));
    let layout = group.layout;
    for (const id of moving) if (layout) layout = removeTerminal(layout, id);
    const activeTerminalId = group.activeTerminalId && moving.includes(group.activeTerminalId) ? terminalIds[0] ?? null : group.activeTerminalId;
    return { ...group, terminalIds, layout, activeTerminalId };
  });
  return { ...state, groups };
}

/**
 * Puts a spawned sub-agent into the group of its parent terminal, so the sidebar lists it right under the parent.
 * The group's pane layout, its active terminal and the workspace's active group stay as they were: the parent's
 * screen does not shrink and focus is not taken. An unknown parent falls back to the active workspace's active group.
 * Returns the workspaces unchanged when the id is already placed.
 */
export function placeAgentTerminal(workspaces: TerminalWorkspace[], activeWorkspaceId: string, spawn: AgentSpawned): TerminalWorkspace[] {
  if (workspaces.some((workspace) => workspace.terminalIds.includes(spawn.id))) return workspaces;
  const owner = workspaces.find((workspace) => workspace.terminalIds.includes(spawn.parentId))
    ?? workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];
  if (!owner) return workspaces;
  const target = owner.groups.find((group) => group.terminalIds.includes(spawn.parentId))
    ?? owner.groups.find((group) => group.id === owner.activeGroupId) ?? owner.groups[0];
  if (!target) return workspaces;
  const groups = owner.groups.map((group) => group.id === target.id ? { ...group, terminalIds: [...group.terminalIds, spawn.id] } : group);
  return workspaces.map((workspace) => workspace.id === owner.id ? syncTerminalGroups(workspace, groups, workspace.activeGroupId) : workspace);
}

/** Adds the spawned terminal row once; a repeated event for the same id changes nothing. */
export function addAgentTerminal(terminals: TerminalSession[], spawn: AgentSpawned, now: number, parentName?: string): TerminalSession[] {
  return terminals.some((terminal) => terminal.id === spawn.id) ? terminals : [...terminals, agentTerminalSession(spawn, now, parentName)];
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

/**
 * One top-level sidebar row of a group with the sub-agents listed under it. "parent" stands for a parent terminal that
 * is not in the group (closed, or moved to another group) while its sub-agents still are; it shows as a dimmed row,
 * and `closed` is true when the parent terminal no longer exists at all.
 */
export type AgentSidebarEntry =
  | { kind: "terminal"; terminal: TerminalSession; children: TerminalSession[] }
  | { kind: "parent"; parentId: string; name: string; closed: boolean; children: TerminalSession[] };

/**
 * Sidebar rows of a group's terminals: each sub-agent goes under its top-most ancestor in the group, in spawn order.
 * Sub-agents whose parent is not in the group gather under one "parent" row per missing parent.
 */
export function agentSidebarTree(members: readonly TerminalSession[], allTerminals: readonly TerminalSession[]): AgentSidebarEntry[] {
  const byId = new Map(members.map((terminal) => [terminal.id, terminal]));
  const rootKey = (terminal: TerminalSession): string => {
    let current = terminal;
    const seen = new Set<string>([current.id]);
    while (current.parentId !== undefined && byId.has(current.parentId) && !seen.has(current.parentId)) {
      current = byId.get(current.parentId)!;
      seen.add(current.id);
    }
    return current.parentId !== undefined && !byId.has(current.parentId) ? `parent:${current.parentId}` : current.id;
  };
  const entries: AgentSidebarEntry[] = [];
  const byKey = new Map<string, AgentSidebarEntry>();
  for (const terminal of members) {
    const key = rootKey(terminal);
    let entry = byKey.get(key);
    if (!entry) {
      if (key.startsWith("parent:")) {
        const parentId = key.slice("parent:".length);
        const parent = allTerminals.find((item) => item.id === parentId);
        entry = { kind: "parent", parentId, name: parent?.name ?? terminal.parentName ?? "terminal", closed: !parent, children: [] };
      } else {
        entry = { kind: "terminal", terminal: byId.get(key)!, children: [] };
      }
      byKey.set(key, entry);
      entries.push(entry);
    }
    if (key !== terminal.id) entry.children.push(terminal);
  }
  return entries;
}

/** The counter on a parent row: "1 agent", "2 agents". */
export function agentCountLabel(count: number): string {
  return `${count} agent${count === 1 ? "" : "s"}`;
}

/**
 * What the pane area shows for a group. Sub-agents never take part in the split layout, so the parent's screen keeps
 * its size; a sub-agent is shown only while it is the focused (single) terminal. A sub-agent that is merely the active
 * terminal gives way to its parent (or the first other terminal) when the group is not focused on it.
 */
export function agentPaneView(input: { layout: LayoutNode | null; visibleIds: readonly string[]; focusedId: string | null; activeId: string | null; terminals: readonly TerminalSession[] }): { layout: LayoutNode | null; visibleIds: string[]; activeId: string | null } {
  const agentIds = new Set(input.terminals.filter((terminal) => terminal.parentId !== undefined).map((terminal) => terminal.id));
  let layout = input.layout;
  for (const id of agentIds) if (layout) layout = removeTerminal(layout, id);
  const visibleIds = input.visibleIds.filter((id) => !agentIds.has(id) || id === input.focusedId);
  let activeId = input.activeId;
  if (activeId && agentIds.has(activeId) && activeId !== input.focusedId) {
    const parentId = input.terminals.find((terminal) => terminal.id === activeId)?.parentId;
    activeId = parentId && visibleIds.includes(parentId) ? parentId : visibleIds.find((id) => !agentIds.has(id)) ?? null;
  }
  return { layout, visibleIds, activeId };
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

/** The deepest indent the panel draws; deeper rows keep their real depth in data but indent no further. */
export const AGENT_TREE_MAX_INDENT = 6;

/** One visible row of the nested agent tree, in display order. */
export type AgentTreeRow = { terminal: TerminalSession; depth: number; hasChildren: boolean; expanded: boolean };

/**
 * Flattens terminals into a nested tree in display order: each agent sits right under its parent, children in spawn
 * (array) order. Depth is computed from parentId, never read from the backend. A terminal whose parent is not in the
 * list (or has no parent) is a root. Rows under a collapsed agent are left out. Cycles in parentId are broken so every
 * terminal appears at most once.
 */
export function agentTreeRows(terminals: readonly TerminalSession[], collapsed: ReadonlySet<string> = new Set()): AgentTreeRow[] {
  const ids = new Set(terminals.map((terminal) => terminal.id));
  const childrenOf = new Map<string, TerminalSession[]>();
  const roots: TerminalSession[] = [];
  for (const terminal of terminals) {
    if (terminal.parentId !== undefined && terminal.parentId !== terminal.id && ids.has(terminal.parentId)) {
      childrenOf.set(terminal.parentId, [...(childrenOf.get(terminal.parentId) ?? []), terminal]);
    } else {
      roots.push(terminal);
    }
  }
  const visited = new Set<string>();
  const rows: AgentTreeRow[] = [];
  const visit = (terminal: TerminalSession, depth: number, hidden: boolean) => {
    if (visited.has(terminal.id)) return;
    visited.add(terminal.id);
    const children = childrenOf.get(terminal.id) ?? [];
    const expanded = !collapsed.has(terminal.id);
    if (!hidden) rows.push({ terminal, depth, hasChildren: children.length > 0, expanded });
    for (const child of children) visit(child, depth + 1, hidden || !expanded);
  };
  for (const root of roots) visit(root, 0, false);
  // Only a parent cycle leaves terminals unvisited; show them as roots so nothing disappears.
  for (const terminal of terminals) visit(terminal, 0, false);
  return rows;
}

/** The ids of a terminal and every sub-agent below it (transitively), in spawn order. Empty when the id is unknown. */
export function agentSubtreeIds(terminals: readonly TerminalSession[], rootId: string): string[] {
  if (!terminals.some((terminal) => terminal.id === rootId)) return [];
  const drop = new Set<string>([rootId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const terminal of terminals) {
      if (!drop.has(terminal.id) && terminal.parentId !== undefined && drop.has(terminal.parentId)) {
        drop.add(terminal.id);
        grew = true;
      }
    }
  }
  return terminals.filter((terminal) => drop.has(terminal.id)).map((terminal) => terminal.id);
}

/** The terminal list without a closed terminal and all of its sub-agents. Unknown id: the same rows, as a new array. */
export function removeAgentSubtree(terminals: readonly TerminalSession[], closedId: string): TerminalSession[] {
  const dropped = new Set(agentSubtreeIds(terminals, closedId));
  return terminals.filter((terminal) => !dropped.has(terminal.id));
}
