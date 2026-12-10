import { useCallback, useState } from "react";
import { LoadingState } from "../../components/LoadingState";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { GitRepositoryChanges, type FileChange } from "./GitRepositoryChanges";
import { matchesRepositoryQuery, readyRepositories, repositoryKey, useRepositoryEntries, visibleRepositoryEntries, type RepositoryEntry } from "./repositoryEntries";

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
  const [query, setQuery] = useState("");
  /** The most recently clicked repository card; only it carries the active indicator. */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const visibleEntries = visibleRepositoryEntries(entries);
  const entryPath = (entry: RepositoryEntry) => (entry.info ? entry.info.root : entry.path);
  const matchCount = visibleEntries.filter((entry) => matchesRepositoryQuery(entryPath(entry), query)).length;
  const pendingCount = repositories.filter((repo) => pendingRoots.has(repo.root)).length;

  return <div className="tool-view git-changes-view">
    {repositories.length === 0 && !loading ? <div className="empty-repository"><div className="empty-icon">⌂</div><h2>{repoPaths.length ? "No Git repository found" : "No repository opened"}</h2><p>{repoPaths.length ? "Add a folder that belongs to a Git repository to view its changes." : "Open a folder to view its changes."}</p><button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button></div> : <>
    <div className="git-repository-caption"><span className="git-repository-caption-label">Repository</span><span className="git-repository-caption-count">{`${repositories.length} total · ${pendingCount} pending`}</span></div>
    <div className="git-repository-search">
      <input type="search" aria-label="Search repositories" placeholder="Search repositories" autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); } }} />
      {query && <button type="button" className="git-repository-search-clear" aria-label="Clear repository search" onClick={() => setQuery("")}>×</button>}
    </div>
    <div className="git-repository-list" aria-label="Git repositories">
      {visibleEntries.map((entry) => <div key={entry.info ? repositoryKey(entry.info.root) : "pending:" + entry.path} className={`git-repository-slot${entry.info && repositoryKey(entry.info.root) === activeKey ? " is-active" : ""}`} onClick={() => { if (entry.info) setActiveKey(repositoryKey(entry.info.root)); }} hidden={!matchesRepositoryQuery(entryPath(entry), query)}>
        {entry.info
          ? <GitRepositoryChanges repoInfo={entry.info} refreshNonce={refreshNonce} onBranchChanged={() => { setRefreshNonce((value) => value + 1); shared?.refresh(); }} onPendingChange={onPendingChange} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} onOpenCommitFile={onOpenCommitFile} onError={onError} />
          : <PendingRepositoryCard path={entry.path} />}
      </div>)}
      {visibleEntries.length > 0 && matchCount === 0 && <div className="git-repository-search-empty" role="status">No repositories match</div>}
    </div></>}
  </div>;
}
