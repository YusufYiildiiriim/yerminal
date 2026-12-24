import { useSyncExternalStore } from "react";

/**
 * Unsent commit messages, one per repository root. They live as long as the app is open (never written to disk),
 * so switching the tool, workspace or repository, which unmounts the commit box, does not lose them.
 */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getCommitDraft(repoPath: string): string {
  return drafts.get(repoPath) ?? "";
}

export function setCommitDraft(repoPath: string, message: string): void {
  if (message) drafts.set(repoPath, message); else drafts.delete(repoPath);
  listeners.forEach((listener) => listener());
}

/** Drops the draft after a commit, unless it was edited while the commit was running. */
export function clearCommittedDraft(repoPath: string, committed: string): void {
  if (getCommitDraft(repoPath) === committed) setCommitDraft(repoPath, "");
}

/** The repository's draft; only the component reading it re-renders when it changes. */
export function useCommitDraft(repoPath: string): string {
  return useSyncExternalStore(subscribe, () => getCommitDraft(repoPath));
}
