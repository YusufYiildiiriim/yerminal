import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { compareMatches, matchScore } from "../explorer/entrySearch";
import { isSameOrDescendantTreePath } from "../explorer/workspaceTree";

type FolderEntry = { name: string; path: string; isDir: boolean };
export type FolderMatch = FolderEntry & { root: string };
type FolderSearchState = { matches: FolderMatch[]; loading: boolean; error: string | null };

const IDLE: FolderSearchState = { matches: [], loading: false, error: null };
const MATCH_LIMIT = 200;

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Roots inside another root are covered by its search. */
function outermostRoots(roots: readonly string[]): string[] {
  return roots.filter((root, index) => !roots.some((other, otherIndex) => otherIndex !== index
    && isSameOrDescendantTreePath(other, root)
    && (!isSameOrDescendantTreePath(root, other) || otherIndex < index)));
}

/** Searches every folder below `roots`, expanded in the tree or not, and the roots themselves. */
export function useFolderSearch(roots: readonly string[], query: string): FolderSearchState {
  const term = query.trim();
  const [state, setState] = useState<FolderSearchState>(IDLE);

  useEffect(() => {
    if (!term) {
      setState(IDLE);
      return;
    }
    if (!isTauri()) {
      setState({ ...IDLE, error: "Folder search is available in the desktop app." });
      return;
    }
    let cancelled = false;
    setState({ ...IDLE, loading: true });
    const timeout = window.setTimeout(() => {
      const searched = outermostRoots(roots);
      void Promise.allSettled(searched.map(async (root) => {
        const entries = await invoke<FolderEntry[]>("search_workspace_files", { root, query: term, include: "folders", limit: 100 });
        return entries.map((entry) => ({ ...entry, root }));
      })).then((outcomes) => {
        if (cancelled) return;
        const found = new Map<string, FolderMatch>();
        const add = (match: FolderMatch) => {
          const key = match.path.toLowerCase();
          if (!found.has(key)) found.set(key, match);
        };
        // The backend lists what is below a root, not the root itself. Name matches only: the row shows its full path.
        roots.map((root) => ({ name: folderName(root), path: root, isDir: true, root }))
          .filter((match) => matchScore(match, term) < 3)
          .forEach(add);
        outcomes.forEach((outcome) => { if (outcome.status === "fulfilled") outcome.value.forEach(add); });
        const matches = [...found.values()].sort((left, right) => compareMatches(left, right, term)).slice(0, MATCH_LIMIT);
        const failed = matches.length === 0 && outcomes.some((outcome) => outcome.status === "rejected");
        setState({ matches, loading: false, error: failed ? "Could not search these folders." : null });
      });
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [roots, term]);

  return state;
}
