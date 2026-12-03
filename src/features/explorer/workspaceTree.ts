export type WorkspaceEntry = { name: string; path: string; isDir: boolean; size: number | null; extension: string | null };

function normalizeTreePath(path: string) {
  const normalized = path.replace(/[\\/]+/g, "\\").toLowerCase();
  return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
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
