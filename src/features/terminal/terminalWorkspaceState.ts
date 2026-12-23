import { createInitialTerminalGroups, type TerminalGroup } from "./terminalWorkspaceActions";
import type { ShellKind, TerminalWorkspace } from "./terminalTypes";
import { mergeWorkspaceFolders, normalizeWorkspaceFolders, readWorkspace } from "../workspace/workspaceFolders";

export type TerminalWorkspaceState = { workspaces: TerminalWorkspace[]; activeId: string };
type PersistedTerminalGroup = { id: string; name: string };
export type PersistedTerminalWorkspace = { id: string; name: string; rootPath: string; folderPaths: string[]; groups: PersistedTerminalGroup[]; activeGroupId: string; lastUsedAt?: number };

export const TERMINAL_WORKSPACES_STORAGE_KEY = "yerminal.terminal-workspaces";
/**
 * Id prefix of the separate "Agents · <parent>" groups older builds created for sub-agents. Sub-agents now sit under
 * their parent in the parent's group and are never restored, so such saved groups are dropped when groups are read.
 */
export const LEGACY_AGENT_GROUP_PREFIX = "agents-group-";

export function syncTerminalGroups(workspace: TerminalWorkspace, groups: TerminalGroup[], activeGroupId: string): TerminalWorkspace {
  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? groups[0] ?? createInitialTerminalGroups().groups[0];
  const safeGroups = groups.length > 0 ? groups : [activeGroup];
  return {
    ...workspace,
    groups: safeGroups,
    activeGroupId: activeGroup.id,
    terminalIds: safeGroups.flatMap((group) => group.terminalIds),
    activeTerminalId: activeGroup.activeTerminalId,
    layout: activeGroup.layout,
  };
}

function restoreTerminalGroups(groupsValue: unknown, activeGroupIdValue: unknown): Pick<TerminalWorkspace, "groups" | "activeGroupId"> {
  const groups: TerminalGroup[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  if (Array.isArray(groupsValue)) {
    for (const value of groupsValue) {
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const rawName = typeof record.name === "string" ? record.name.trim() : "";
      if (!id || !rawName || seenIds.has(id) || id.startsWith(LEGACY_AGENT_GROUP_PREFIX)) continue;
      seenIds.add(id);
      let name = rawName;
      let suffix = 2;
      while (seenNames.has(name.toLocaleLowerCase())) name = `${rawName} (${suffix++})`;
      seenNames.add(name.toLocaleLowerCase());
      groups.push({ id, name, terminalIds: [], activeTerminalId: null, layout: null });
    }
  }
  if (groups.length === 0) return createInitialTerminalGroups();
  const activeGroupId = typeof activeGroupIdValue === "string" && groups.some((group) => group.id === activeGroupIdValue)
    ? activeGroupIdValue
    : groups[0].id;
  return { groups, activeGroupId };
}

export function updateActiveTerminalGroup(workspace: TerminalWorkspace, update: (group: TerminalGroup) => TerminalGroup): TerminalWorkspace {
  const group = workspace.groups.find((item) => item.id === workspace.activeGroupId) ?? workspace.groups[0];
  if (!group) return workspace;
  return syncTerminalGroups(workspace, workspace.groups.map((item) => item.id === group.id ? update(item) : item), group.id);
}

export function updateTerminalGroup(workspace: TerminalWorkspace, groupId: string, update: (group: TerminalGroup) => TerminalGroup): TerminalWorkspace {
  if (!workspace.groups.some((group) => group.id === groupId)) return workspace;
  return syncTerminalGroups(workspace, workspace.groups.map((group) => group.id === groupId ? update(group) : group), workspace.activeGroupId);
}

export function readTerminalWorkspaceState(): TerminalWorkspaceState {
  const legacyWorkspace = readWorkspace();
  try {
    const value = localStorage.getItem(TERMINAL_WORKSPACES_STORAGE_KEY);
    const parsed: unknown = value ? JSON.parse(value) : null;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const workspaces: TerminalWorkspace[] = [];
      const folderStateIds = new Set<string>();
      const seenIds = new Set<string>();
      const rows: unknown[] = Array.isArray(record.workspaces) ? record.workspaces : [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const workspace = row as Record<string, unknown>;
        const id = typeof workspace.id === "string" ? workspace.id.trim() : "";
        const name = typeof workspace.name === "string" ? workspace.name.trim() : "";
        const savedRootPath = typeof workspace.rootPath === "string" ? workspace.rootPath : "";
        const hasFolderState = Array.isArray(workspace.folderPaths);
        const folderPaths = hasFolderState ? normalizeWorkspaceFolders(workspace.folderPaths) : [];
        if (!id || !name || seenIds.has(id)) continue;
        seenIds.add(id);
        if (hasFolderState) folderStateIds.add(id);
        workspaces.push({
          id,
          name,
          rootPath: hasFolderState && savedRootPath && !folderPaths.includes(savedRootPath) ? "" : savedRootPath,
          folderPaths,
          terminalIds: [],
          activeTerminalId: null,
          layout: null,
          ...(typeof workspace.lastUsedAt === "number" && Number.isFinite(workspace.lastUsedAt) ? { lastUsedAt: workspace.lastUsedAt } : {}),
          ...restoreTerminalGroups(workspace.groups, workspace.activeGroupId),
        });
      }
      if (workspaces.length > 0) {
        const activeId = typeof record.activeId === "string" && workspaces.some((workspace) => workspace.id === record.activeId)
          ? record.activeId
          : workspaces[0].id;
        const migratedWorkspaces = workspaces.map((workspace) => {
          if (folderStateIds.has(workspace.id)) return workspace;
          if (workspace.id === activeId) {
            const folderPaths = mergeWorkspaceFolders(legacyWorkspace.folders, workspace.rootPath ? [workspace.rootPath] : []);
            const rootPath = legacyWorkspace.activePath && folderPaths.includes(legacyWorkspace.activePath)
              ? legacyWorkspace.activePath
              : workspace.rootPath && folderPaths.includes(workspace.rootPath)
                ? workspace.rootPath
                : folderPaths[0] ?? "";
            return { ...workspace, folderPaths, rootPath };
          }
          const folderPaths = workspace.rootPath ? [workspace.rootPath] : [];
          return { ...workspace, folderPaths, rootPath: folderPaths[0] ?? "" };
        });
        return { workspaces: migratedWorkspaces, activeId };
      }
    }
  } catch {
    // Invalid or unavailable local storage falls back to the legacy workspace root.
  }
  const id = crypto.randomUUID();
  const folderPaths = legacyWorkspace.folders;
  const rootPath = legacyWorkspace.activePath && folderPaths.includes(legacyWorkspace.activePath)
    ? legacyWorkspace.activePath
    : folderPaths[0] ?? "";
  return {
    workspaces: [{ id, name: "Workspace 1", rootPath, folderPaths, terminalIds: [], activeTerminalId: null, layout: null, ...createInitialTerminalGroups() }],
    activeId: id,
  };
}
export function changeDirectoryCommand(shell: ShellKind, path: string): string {
  if (shell === "powershell") {
    const escapedPath = path.replace(/'/g, "''");
    return `Set-Location -LiteralPath '${escapedPath}'\r`;
  }
  const escapedPath = path.replace(/'/g, "'\\''");
  return `cd -- '${escapedPath}'\n`;
}
