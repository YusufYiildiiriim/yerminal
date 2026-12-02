/**
 * What a watcher path means for one repository:
 * - index: `<repo>/.git/index` (staging changed)
 * - head: `<repo>/.git/HEAD` (branch switched)
 * - worktree: any other file inside the repository's worktree
 * - ignored: outside the repository, or Git internals other than index and HEAD
 */
export type WatchPathKind = "index" | "head" | "worktree" | "ignored";

function normalizeWatchPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function classifyWatchPath(path: string, repoRoot: string): WatchPathKind {
  const root = normalizeWatchPath(repoRoot);
  const target = normalizeWatchPath(path);
  if (!root || !target) return "ignored";
  if (target === root) return "worktree";
  if (!target.startsWith(root + "/")) return "ignored";
  const relative = target.slice(root.length + 1);
  if (relative === ".git/index") return "index";
  if (relative === ".git/head") return "head";
  if (relative === ".git" || relative.startsWith(".git/")) return "ignored";
  return "worktree";
}
