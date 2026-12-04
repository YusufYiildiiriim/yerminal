export type WorkspaceEntry = { name: string; path: string; isDir: boolean; size: number | null; extension: string | null };

function normalizeTreePath(path: string) {
  const normalized = path.replace(/[\\/]+/g, "\\").toLowerCase();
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

export function isSameOrDescendantTreePath(parent: string, child: string) {
  const normalizedParent = normalizeTreePath(parent);
  const normalizedChild = normalizeTreePath(child);
  return normalizedChild === normalizedParent || normalizedChild.startsWith(normalizedParent.endsWith("\\") ? normalizedParent : `${normalizedParent}\\`);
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
