import { useCallback, useState } from "react";
import { LoadingState } from "../../components/LoadingState";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { GitRepositoryChanges, type FileChange } from "./GitRepositoryChanges";
import { readyRepositories, repositoryKey, useRepositoryEntries, visibleRepositoryEntries, type RepositoryEntry } from "./repositoryEntries";

/** A repository folder whose Git state is still being read: its name and a loading line hold its place in the list. */
function PendingRepositoryCard({ path }: { path: string }) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return <section className="git-repository-section is-loading" aria-busy="true">
    <header className="git-repository-heading"><div className="git-repository-toggle is-static" title={path}><span className="git-repository-name"><strong>{name}</strong></span></div></header>
    <LoadingState label="Loading repository…" centered />
  </section>;
}

export function GitChanges({ repoPaths, shared, onOpenRepository, onOpenDiff, onOpenFile, onOpenCommitFile, onError }: { repoPaths: string[]; shared?: { entries: RepositoryEntry[]; refresh: () => void }; onOpenRepository: () => void; onOpenDiff: (root: string, change: FileChange, staged: boolean, summary: string) => void; onOpenFile: (root: string, relativePath: string) => void; onOpenCommitFile: (root: string, commit: CommitInfo, file: CommitFileChange) => void; onError: (message: string) => void }) {
  const [refreshNonce, setRefreshNonce] = useState(0);
  // With `shared`, the parent owns the repository reads and this view only draws them.
  const ownEntries = useRepositoryEntries(shared ? [] : repoPaths, refreshNonce);
  const entries = shared ? shared.entries : ownEntries;
  const repositories = readyRepositories(entries);
  const loading = entries.some((entry) => entry.info === undefined);
  // Repositories with pending work (changes or unpushed commits), reported by each GitRepositoryChanges card.
  const [pendingRoots, setPendingRoots] = useState<ReadonlySet<string>>(() => new Set());
  const onPendingChange = useCallback((root: string, pending: boolean) => {
    setPendingRoots((current) => {
      if (current.has(root) === pending) return current;
      const next = new Set(current);
      if (pending) next.add(root); else next.delete(root);
      return next;
    });
  }, []);
  const pendingCount = repositories.filter((repo) => pendingRoots.has(repo.root)).length;

  return <div className="tool-view git-changes-view">
    {repositories.length === 0 && !loading ? <div className="empty-repository"><div className="empty-icon">⌂</div><h2>{repoPaths.length ? "No Git repository found" : "No repository opened"}</h2><p>{repoPaths.length ? "Add a folder that belongs to a Git repository to view its changes." : "Open a folder to view its changes."}</p><button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button></div> : <>
    <div className="git-repository-caption"><span className="git-repository-caption-label">Repository</span><span className="git-repository-caption-count">{`${repositories.length} total · ${pendingCount} pending`}</span></div>
    <div className="git-repository-list" aria-label="Git repositories">
      {visibleRepositoryEntries(entries).map((entry) => entry.info
        ? <GitRepositoryChanges key={repositoryKey(entry.info.root)} repoInfo={entry.info} refreshNonce={refreshNonce} onBranchChanged={() => { setRefreshNonce((value) => value + 1); shared?.refresh(); }} onPendingChange={onPendingChange} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} onOpenCommitFile={onOpenCommitFile} onError={onError} />
        : <PendingRepositoryCard key={"pending:" + entry.path} path={entry.path} />)}
    </div></>}
  </div>;
}
