/**
 * What a watcher path means for one repository:
 * - index: `<repo>/.git/index` (staging changed)
 * - head: `<repo>/.git/HEAD` (branch switched)
 * - refs: `<repo>/.git/refs/heads/<branch>`, nested names included (a commit moved the branch)
 * - worktree: any other file inside the repository's worktree
 * - ignored: outside the repository, or Git internals other than index, HEAD, and branch refs
 */
export type WatchPathKind = "index" | "head" | "refs" | "worktree" | "ignored";

/**
 * Makes roots and event paths comparable: slashes unified, Windows verbatim prefixes removed
 * (`\\?\C:\repo` becomes `c:/repo`, `\\?\UNC\server\share` becomes `//server/share`), trailing
 * slashes dropped, lowercased.
 */
function normalizeWatchPath(path: string): string {
  let normalized = path.replace(/\\/g, "/");
  if (normalized.startsWith("//?/UNC/")) normalized = "//" + normalized.slice("//?/UNC/".length);
  else if (normalized.startsWith("//?/")) normalized = normalized.slice("//?/".length);
  return normalized.replace(/\/+$/, "").toLowerCase();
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
  if (relative.startsWith(".git/refs/heads/")) return "refs";
  if (relative === ".git" || relative.startsWith(".git/")) return "ignored";
  return "worktree";
}
