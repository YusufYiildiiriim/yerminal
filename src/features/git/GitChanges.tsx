import { useState } from "react";
import { LoadingState } from "../../components/LoadingState";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { GitRepositoryChanges, type FileChange } from "./GitRepositoryChanges";
import { readyRepositories, repositoryKey, useRepositoryEntries, visibleRepositoryEntries } from "./repositoryEntries";

/** A repository folder whose Git state is still being read: its name and a loading line hold its place in the list. */
function PendingRepositoryCard({ path }: { path: string }) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return <section className="git-repository-section is-loading" aria-busy="true">
    <header className="git-repository-heading"><div className="git-repository-toggle is-static" title={path}><span className="git-repository-name"><strong>{name}</strong></span></div></header>
    <LoadingState label="Loading repository…" centered />
  </section>;
}

export function GitChanges({ repoPaths, onOpenRepository, onOpenDiff, onOpenFile, onOpenCommitFile, onError }: { repoPaths: string[]; onOpenRepository: () => void; onOpenDiff: (root: string, change: FileChange, staged: boolean) => void; onOpenFile: (root: string, relativePath: string) => void; onOpenCommitFile: (root: string, commit: CommitInfo, file: CommitFileChange) => void; onError: (message: string) => void }) {
  const [refreshNonce, setRefreshNonce] = useState(0);
  const entries = useRepositoryEntries(repoPaths, refreshNonce);
  const repositories = readyRepositories(entries);
  const loading = entries.some((entry) => entry.info === undefined);

  return <div className="tool-view git-changes-view">
    <header className="tool-header"><div><h1>Git Changes</h1><p>{repositories.length > 0 ? `${repositories.length} ${repositories.length === 1 ? "repository" : "repositories"}` : loading ? "Loading repositories…" : repoPaths.length ? "Searching opened folders for Git repositories" : "Review your working trees"}</p></div><button className="icon-button refresh-button" aria-label="Refresh repositories and changes" onClick={() => setRefreshNonce((value) => value + 1)} type="button">↻</button></header>
    {repositories.length === 0 && !loading ? <div className="empty-repository"><div className="empty-icon">⌂</div><h2>{repoPaths.length ? "No Git repository found" : "No repository opened"}</h2><p>{repoPaths.length ? "Add a folder that belongs to a Git repository to view its changes." : "Open a folder to view its changes."}</p><button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button></div> : <div className="git-repository-list" aria-label="Git repositories">
      {visibleRepositoryEntries(entries).map((entry) => entry.info
        ? <GitRepositoryChanges key={repositoryKey(entry.info.root)} repoInfo={entry.info} refreshNonce={refreshNonce} onBranchChanged={() => setRefreshNonce((value) => value + 1)} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} onOpenCommitFile={onOpenCommitFile} onError={onError} />
        : <PendingRepositoryCard key={"pending:" + entry.path} path={entry.path} />)}
    </div>}
    <div className="panel-footnote"><span className="read-only-mark">◇</span> Stage, unstage, discard, and commit changes</div>
  </div>;
}
