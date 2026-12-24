/** Folder glyph of the explorer tree (16x16 view box), shared by the search results that list folders. */
export const FOLDER_GLYPH_PATH = "M1.75 4.5a1 1 0 0 1 1-1h3.1l1.4 1.5h5.9a1 1 0 0 1 1 1v6.4H1.75z";

type SearchEntry = { name: string; path: string; root: string; isDir: boolean };

function normalized(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** Path below `root`, or the full path when it is not inside `root` (a root reached through a link). */
export function relativePath(root: string, path: string): string {
  const rootLength = root.replace(/[\\/]+$/, "").length;
  if (!normalized(path).startsWith(`${normalized(root)}/`)) return path;
  return path.slice(rootLength).replace(/^[\\/]+/, "");
}

/** Lower is better. Same order as the backend: exact name, name prefix, name part, path part. */
export function matchScore(entry: SearchEntry, query: string): number {
  const typed = query.trim().toLowerCase().replace(/\\/g, "/");
  const needle = entry.isDir ? typed.replace(/\/+$/, "") : typed;
  const name = entry.name.toLowerCase();
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.includes(needle)) return 2;
  return relativePath(entry.root, entry.path).toLowerCase().replace(/\\/g, "/").includes(needle) ? 3 : 4;
}

/** Best match first, then by path. */
export function compareMatches(left: SearchEntry, right: SearchEntry, query: string): number {
  return matchScore(left, query) - matchScore(right, query)
    || relativePath(left.root, left.path).localeCompare(relativePath(right.root, right.path));
}
