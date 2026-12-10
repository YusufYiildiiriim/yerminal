import { useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export type RepositoryInfo = { root: string; branch: string; state: string; headOid?: string | null; upstreamOid?: string | null };
/** One opened folder. `info` is undefined while its Git state is still being read, null when it is not inside a repository. */
export type RepositoryEntry = { path: string; info: RepositoryInfo | null | undefined };

export function repositoryKey(root: string): string {
  return root.replaceAll("\\", "/").replace(/\/+$/, "").toLocaleLowerCase();
}

/**
 * Every opened folder is read on its own, so each result lands as soon as it is ready instead of waiting
 * for the slowest one. Results from earlier reads stay on screen during a refresh, so cards do not flash.
 */
export function useRepositoryEntries(repoPaths: string[], refreshNonce = 0): RepositoryEntry[] {
  const pathsKey = [...new Set(repoPaths.filter(Boolean))].join("\n");
  const paths = useMemo(() => (pathsKey && isTauri() ? pathsKey.split("\n") : []), [pathsKey]);
  const [results, setResults] = useState<Record<string, RepositoryInfo | null>>({});
  useEffect(() => {
    let cancelled = false;
    // Forget results of folders that were removed, so a folder added back later waits for its own read.
    setResults((current) => {
      const kept = Object.keys(current).filter((path) => paths.includes(path));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept.map((path) => [path, current[path]]));
    });
    for (const path of paths) {
      void invoke<RepositoryInfo>("git_repository_info", { path })
        .catch((): null => null)
        .then((info) => {
          if (!cancelled) setResults((current) => ({ ...current, [path]: info?.root ? info : null }));
        });
    }
    return () => { cancelled = true; };
  }, [paths, refreshNonce]);
  return paths.map((path) => ({ path, info: results[path] }));
}

/**
 * Entries to draw in order: loading folders keep their place, non-repositories and duplicate roots are dropped.
 * A loading folder is also dropped when it sits at, or inside, a root that is already shown, since it will resolve to that card.
 */
export function visibleRepositoryEntries(entries: RepositoryEntry[]): RepositoryEntry[] {
  const shownRoots = entries.flatMap((entry) => (entry.info ? [repositoryKey(entry.info.root)] : []));
  const seen = new Set<string>();
  return entries.flatMap((entry) => {
    if (entry.info === null) return [];
    if (entry.info === undefined) {
      const key = repositoryKey(entry.path);
      const covered = shownRoots.some((root) => key === root || key.startsWith(root + "/"));
      return covered ? [] : [entry];
    }
    const key = repositoryKey(entry.info.root);
    if (seen.has(key)) return [];
    seen.add(key);
    return [entry];
  });
}

export function readyRepositories(entries: RepositoryEntry[]): RepositoryInfo[] {
  return visibleRepositoryEntries(entries).flatMap((entry) => (entry.info ? [entry.info] : []));
}

export function repoLabel(info: RepositoryInfo): string {
  return info.root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || info.root;
}

/** Whether a repository (or still-loading folder) path matches a search query on its name or full path, ignoring case. */
export function matchesRepositoryQuery(path: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return path.toLowerCase().includes(needle);
}
