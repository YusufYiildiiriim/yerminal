export type TreeChange = { path: string; kind: string; staged: boolean; unstaged: boolean };

export type ChangeTreeNode<T extends TreeChange = TreeChange> =
  | { kind: "dir"; name: string; path: string; children: ChangeTreeNode<T>[]; files: T[] }
  | { kind: "file"; name: string; change: T };

type MutableDir<T extends TreeChange> = { name: string; path: string; dirs: Map<string, MutableDir<T>>; files: T[] };

/**
 * Groups changed files by folder, like VS Code's "View as Tree". Folders come first, entries are
 * sorted by name, and a folder that only contains another folder is shown as one `a/b/c` row.
 */
export function buildChangeTree<T extends TreeChange>(changes: T[]): ChangeTreeNode<T>[] {
  const root: MutableDir<T> = { name: "", path: "", dirs: new Map(), files: [] };
  for (const change of changes) {
    const segments = change.path.split("/").filter(Boolean);
    let cursor = root;
    for (const segment of segments.slice(0, -1)) {
      let next = cursor.dirs.get(segment);
      if (!next) {
        next = { name: segment, path: cursor.path ? `${cursor.path}/${segment}` : segment, dirs: new Map(), files: [] };
        cursor.dirs.set(segment, next);
      }
      cursor = next;
    }
    cursor.files.push(change);
  }
  return convert(root);
}

function allFiles<T extends TreeChange>(dir: MutableDir<T>): T[] {
  return [...dir.files, ...[...dir.dirs.values()].flatMap(allFiles)];
}

function convert<T extends TreeChange>(dir: MutableDir<T>): ChangeTreeNode<T>[] {
  const folders: ChangeTreeNode<T>[] = [...dir.dirs.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((child) => {
      let current = child;
      let name = child.name;
      while (current.files.length === 0 && current.dirs.size === 1) {
        current = [...current.dirs.values()][0];
        name = `${name}/${current.name}`;
      }
      return { kind: "dir", name, path: current.path, children: convert(current), files: allFiles(current) } as ChangeTreeNode<T>;
    });
  const files: ChangeTreeNode<T>[] = [...dir.files]
    .sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)))
    .map((change) => ({ kind: "file", name: baseName(change.path), change }) as ChangeTreeNode<T>);
  return [...folders, ...files];
}

export function baseName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

export type FlatTreeRow<T extends TreeChange = TreeChange> =
  | { kind: "dir"; depth: number; node: Extract<ChangeTreeNode<T>, { kind: "dir" }> }
  | { kind: "file"; depth: number; change: T };

/**
 * Flattens the tree into the rows a list shows, in display order. A folder's children are included only
 * when `isOpen` says so for that folder, so a collapsed folder adds one row.
 */
export function flattenTree<T extends TreeChange>(nodes: ChangeTreeNode<T>[], isOpen: (node: Extract<ChangeTreeNode<T>, { kind: "dir" }>) => boolean, depth = 0): FlatTreeRow<T>[] {
  return nodes.flatMap((node): FlatTreeRow<T>[] => {
    if (node.kind === "file") return [{ kind: "file", depth, change: node.change }];
    const row: FlatTreeRow<T> = { kind: "dir", depth, node };
    return isOpen(node) ? [row, ...flattenTree(node.children, isOpen, depth + 1)] : [row];
  });
}

/**
 * The index range [start, end) of rows to render for a fixed-height list: the rows under the viewport
 * plus `overscan` rows on each side. The range is clamped to the list.
 */
export function windowRange(count: number, rowHeight: number, scrollTop: number, viewportHeight: number, overscan = 6): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const visible = Math.ceil(Math.max(0, viewportHeight) / rowHeight);
  const start = Math.min(Math.max(0, first - overscan), count);
  const end = Math.min(count, first + visible + overscan);
  return { start, end: Math.max(start, end) };
}
