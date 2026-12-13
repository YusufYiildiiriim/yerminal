// Pure helpers for choosing a saved workspace from a folder path, naming new workspaces and filtering the open dialog.
// No React, no storage: everything here takes plain data so it can be unit-tested.

export type WorkspaceCandidate = { id: string; name: string; rootPath: string; folderPaths: string[]; lastUsedAt?: number };

export type OpenFolderDecision = { kind: "existing"; id: string } | { kind: "reuse"; id: string; name: string } | { kind: "new"; name: string };

export type MatchOptions = {
  caseInsensitive?: boolean;
  /** The active workspace when it is pristine: with no match, it takes the folder instead of a new workspace being created. */
  reuseId?: string | null;
};

// The name createWorkspace gives a workspace the user did not name ("Workspace 3").
const AUTOMATIC_NAME = /^Workspace \d+$/;

function isWindowsPlatform(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");
}

/**
 * Slashes unified, "." and ".." segments resolved (never above the drive or UNC root), the Windows extended-length
 * prefix removed, no trailing separator (a bare drive root such as C:/ keeps it). Case folded only when case-insensitive.
 */
export function normalizeFolderKey(path: string, caseInsensitive: boolean = isWindowsPlatform()): string {
  let key = path.trim().replace(/\\/g, "/");
  if (key.startsWith("//?/")) {
    key = key.slice(4);
    if (/^UNC\//i.test(key)) key = "//" + key.slice(4);
  }
  let root = "";
  let protectedSegments = 0;
  if (/^[A-Za-z]:(\/|$)/.test(key)) {
    root = `${key.slice(0, 2)}/`;
    key = key.slice(2);
  } else if (key.startsWith("//")) {
    root = "//";
    key = key.slice(2);
    protectedSegments = 2;
  } else if (key.startsWith("/")) {
    root = "/";
    key = key.slice(1);
  }
  const parts: string[] = [];
  for (const segment of key.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > protectedSegments) parts.pop();
      continue;
    }
    parts.push(segment);
  }
  const joined = root + parts.join("/");
  return caseInsensitive ? joined.toLocaleLowerCase() : joined;
}

// A folder is inside a root when it equals the root or starts with "root/". "C:/ab" is not inside "C:/a".
function isInsideFolder(folderKey: string, rootKey: string): boolean {
  if (folderKey === rootKey) return true;
  const prefix = rootKey.endsWith("/") ? rootKey : `${rootKey}/`;
  return folderKey.startsWith(prefix);
}

function mostRecent(pool: WorkspaceCandidate[]): WorkspaceCandidate | null {
  if (pool.length === 0) return null;
  // Strictly greater: on a tie, or when no candidate has last-used data, the first one in list order wins.
  let best = pool[0];
  for (const candidate of pool.slice(1)) {
    if ((candidate.lastUsedAt ?? -Infinity) > (best.lastUsedAt ?? -Infinity)) best = candidate;
  }
  return best;
}

/**
 * Exact folder match first (rootPath or any folder of the workspace). Only when there is none, a workspace
 * whose folder contains the chosen folder. Several matches: the most recently used one.
 */
export function findWorkspaceForFolder(folder: string, candidates: WorkspaceCandidate[], options: MatchOptions = {}): string | null {
  const caseInsensitive = options.caseInsensitive ?? isWindowsPlatform();
  const target = normalizeFolderKey(folder, caseInsensitive);
  if (!target) return null;
  const foldersOf = (candidate: WorkspaceCandidate) => [candidate.rootPath, ...candidate.folderPaths]
    .filter((path) => path.trim() !== "")
    .map((path) => normalizeFolderKey(path, caseInsensitive));
  const exact = candidates.filter((candidate) => foldersOf(candidate).some((key) => key === target));
  const pool = exact.length > 0
    ? exact
    : candidates.filter((candidate) => foldersOf(candidate).some((key) => isInsideFolder(target, key)));
  return mostRecent(pool)?.id ?? null;
}

/** Base name if free (case-insensitive), otherwise "base (2)", "base (3)", ... */
export function uniqueWorkspaceName(base: string, existingNames: string[]): string {
  const taken = new Set(existingNames.map((name) => name.trim().toLocaleLowerCase()));
  if (!taken.has(base.toLocaleLowerCase())) return base;
  let suffix = 2;
  while (taken.has(`${base} (${suffix})`.toLocaleLowerCase())) suffix++;
  return `${base} (${suffix})`;
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** A workspace nobody has used yet: no folders, no terminals in any group, no editor tabs. Opening a folder may take it over. */
export function isPristineWorkspace(workspace: { folderPaths: string[]; rootPath: string; terminalIds: string[]; groups: { terminalIds: string[] }[] }, editorTabCount: number): boolean {
  return workspace.folderPaths.length === 0 && workspace.rootPath === "" && workspace.terminalIds.length === 0
    && workspace.groups.every((group) => group.terminalIds.length === 0) && editorTabCount === 0;
}

/**
 * What "Open folder" does with the picked folder: open the matching saved workspace; reuse the pristine active one
 * (renamed after the folder only while it still has an automatic "Workspace N" name); or create one named after the folder.
 */
export function resolveOpenFolder(folder: string, candidates: WorkspaceCandidate[], options: MatchOptions = {}): OpenFolderDecision {
  const id = findWorkspaceForFolder(folder, candidates, options);
  if (id) return { kind: "existing", id };
  const name = folderName(folder);
  if (options.reuseId) {
    const reused = candidates.find((candidate) => candidate.id === options.reuseId);
    const others = candidates.filter((candidate) => candidate.id !== options.reuseId).map((candidate) => candidate.name);
    const keepsOwnName = reused !== undefined && !AUTOMATIC_NAME.test(reused.name);
    return { kind: "reuse", id: options.reuseId, name: keepsOwnName ? reused.name : uniqueWorkspaceName(name, others) };
  }
  return { kind: "new", name: uniqueWorkspaceName(name, candidates.map((candidate) => candidate.name)) };
}

/** Case-insensitive search over the workspace name and its folder paths. Empty query keeps every workspace in order. */
export function filterWorkspaces<T extends WorkspaceCandidate>(workspaces: T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return workspaces;
  return workspaces.filter((workspace) => workspace.name.toLocaleLowerCase().includes(needle)
    || workspace.folderPaths.some((path) => path.toLocaleLowerCase().includes(needle)));
}

/** Short relative label for the last-used time. Shown only when the workspace has a timestamp. */
export function formatLastUsed(timestamp: number, now: number): string {
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "yesterday";
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} days ago`;
  return new Date(timestamp).toLocaleDateString();
}
