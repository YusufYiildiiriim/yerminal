export type WorkspaceEntry = { name: string; path: string; isDir: boolean; size: number | null; extension: string | null };

// Windows canonical paths from the backend carry a verbatim prefix
// (\\?\C:\... or \\?\UNC\server\...) while workspace roots usually do not;
// both forms must compare as the same folder.
function stripVerbatimPrefix(path: string) {
  return path.replace(/^[\\/]{2}\?[\\/]UNC[\\/]/i, "\\\\").replace(/^[\\/]{2}\?[\\/]/, "");
}

function normalizeTreePath(path: string) {
  const normalized = stripVerbatimPrefix(path).replace(/[\\/]+/g, "\\").toLowerCase();
  return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
}

function parentTreePath(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return index > 0 ? trimmed.slice(0, index) : null;
}

/**
 * Expanded folders whose listing can change because of `changedPaths`: a folder
 * that directly contains a changed path, or that is itself a changed path.
 * Everything else is left alone, so an fs event re-reads only what it touched.
 */
export function directoriesAffectedBy(changedPaths: string[], expandedPaths: Record<string, boolean>): string[] {
  if (changedPaths.length === 0) return [];
  const affected = new Set<string>();
  for (const changed of changedPaths) {
    affected.add(normalizeTreePath(changed));
    const parent = parentTreePath(changed);
    if (parent) affected.add(normalizeTreePath(parent));
  }
  return Object.keys(expandedPaths).filter((path) => expandedPaths[path] && affected.has(normalizeTreePath(path)));
}

export type WorkspaceTreeRow = { entry: WorkspaceEntry; depth: number; parentPath: string };

/**
 * Visible tree rows of one folder in display order: children of expanded
 * folders, depth-first. Root children are at depth 1, matching the panel.
 */
export function flattenWorkspaceRows(rootPath: string, entriesByPath: Record<string, WorkspaceEntry[]>, expandedPaths: Record<string, boolean>): WorkspaceTreeRow[] {
  const rows: WorkspaceTreeRow[] = [];
  const visit = (parentPath: string, depth: number) => {
    for (const entry of entriesByPath[parentPath] ?? []) {
      rows.push({ entry, depth, parentPath });
      if (entry.isDir && expandedPaths[entry.path]) visit(entry.path, depth + 1);
    }
  };
  visit(rootPath, 1);
  return rows;
}

export type ExplorerMessageTone = "loading" | "error" | "empty";

/** One line of the explorer list: a tree entry, or a status line (loading, error, empty) under a folder. */
export type ExplorerRow =
  | { kind: "entry"; key: string; entry: WorkspaceEntry; depth: number; parentPath: string }
  | { kind: "message"; key: string; tone: ExplorerMessageTone; path: string; parentPath: string | null; depth: number; error?: string };

export type ExplorerTreeState = {
  expandedPaths: Record<string, boolean>;
  entriesByPath: Record<string, WorkspaceEntry[]>;
  loadingPaths: Record<string, boolean>;
  errorsByPath: Record<string, string>;
  isLoaded: (path: string) => boolean;
};

/** Key of a status row. Starts with "msg|", which no entry path can (paths begin with a drive or "/"). */
export function explorerMessageKey(tone: ExplorerMessageTone, path: string): string {
  return `msg|${tone}|${path}`;
}

/**
 * Every visible explorer row of one workspace root in display order. Expanded folders
 * contribute their status line (loading, error or empty) directly before their children.
 * Root-level status rows have depth 0; root children are at depth 1.
 */
export function flattenExplorerRows(rootPath: string, state: ExplorerTreeState): ExplorerRow[] {
  const rows: ExplorerRow[] = [];
  const pushMessages = (path: string, parentPath: string | null, depth: number) => {
    const loading = Boolean(state.loadingPaths[path]);
    const error = state.errorsByPath[path];
    const push = (tone: ExplorerMessageTone, extra: { error?: string } = {}) => {
      rows.push({ kind: "message", key: explorerMessageKey(tone, path), tone, path, parentPath, depth, ...extra });
    };
    if (loading) push("loading");
    if (error) push("error", { error });
    if (!loading && !error && (state.entriesByPath[path] ?? []).length === 0 && state.isLoaded(path)) push("empty");
  };
  const visit = (parentPath: string, depth: number) => {
    for (const entry of state.entriesByPath[parentPath] ?? []) {
      rows.push({ kind: "entry", key: entry.path, entry, depth, parentPath });
      if (entry.isDir && state.expandedPaths[entry.path]) {
        pushMessages(entry.path, parentPath, depth);
        visit(entry.path, depth + 1);
      }
    }
  };
  pushMessages(rootPath, null, 0);
  visit(rootPath, 1);
  return rows;
}

export function isSameOrDescendantTreePath(parent: string, child: string) {
  const normalizedParent = normalizeTreePath(parent);
  const normalizedChild = normalizeTreePath(child);
  return normalizedChild === normalizedParent || normalizedChild.startsWith(normalizedParent.endsWith("\\") ? normalizedParent : `${normalizedParent}\\`);
}

/**
 * Expanded state after opening `paths` in `root`. Collapsing applies across workspace roots only:
 * inside one root, sibling folders stay open together.
 */
export function expandWithinRoots(current: Record<string, boolean>, root: string, paths: string[], collapseOtherFolders: boolean): Record<string, boolean> {
  const kept = collapseOtherFolders
    ? Object.fromEntries([root, ...Object.keys(current).filter((candidate) => current[candidate] && isSameOrDescendantTreePath(root, candidate))].map((path) => [path, true]))
    : current;
  return { ...kept, ...Object.fromEntries(paths.map((path) => [path, true])) };
}

// Must stay in sync with the marker emitted by src-tauri/src/workspace_fs.rs
// when a path no longer exists on disk: the explorer silently drops tree
// entries carrying it instead of showing an inline error banner.
const WORKSPACE_ITEM_MISSING_MARKER = "Workspace item no longer exists";

export function isWorkspaceItemMissing(reason: unknown): boolean {
  return String(reason).includes(WORKSPACE_ITEM_MISSING_MARKER);
}

export function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
