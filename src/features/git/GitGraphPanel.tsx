import { useState } from "react";
import { LoadingState } from "../../components/LoadingState";
import { RepoSelect } from "./RepoSelect";
import { GitGraphList } from "./GitGraphList";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { readyRepositories, repoLabel, useRepositoryEntries } from "./repositoryEntries";

export function GitGraphPanel({ repoPaths, onOpenRepository, onError, onOpenFile }: { repoPaths: string[]; onOpenRepository: () => void; onError: (message: string) => void; onOpenFile: (commit: CommitInfo, file: CommitFileChange, root: string) => void }) {
  const [refreshNonce, setRefreshNonce] = useState(0);
  const entries = useRepositoryEntries(repoPaths, refreshNonce);
  const repositories = readyRepositories(entries);
  const loading = entries.some((entry) => entry.info === undefined);
  const [selectedRoot, setSelectedRoot] = useState("");
  const selected = repositories.find((info) => info.root === selectedRoot) ?? repositories[0] ?? null;
  // Pin the repository shown by default, so one that resolves later cannot move the graph. Only a user pick or removing the shown repository changes it.
  if (selected && selected.root !== selectedRoot) setSelectedRoot(selected.root);
  if (!selected && loading) return <LoadingState label="Loading repositories…" />;
  if (!selected) {
    return <div className="g-empty-repo">
      <h2>{repoPaths.length ? "No Git repository found" : "History unavailable"}</h2>
      <p>{repoPaths.length ? "Add a folder that belongs to a Git repository to browse its commit graph." : "Open a folder to browse its commit graph."}</p>
      <button className="primary-button" onClick={onOpenRepository} type="button">Open Folder</button>
    </div>;
  }
  return <div className="gg-panel">
    {/* Repository row: dot, then the repository name (a themed dropdown with several repositories). Git Graph always shows every branch, so there is no branch picker. */}
    <div className="gg-repo-row">
      <span className="gg-repo-dot" aria-hidden="true" />
      {repositories.length > 1
        ? <RepoSelect label="Select repository" value={selected.root} onChange={setSelectedRoot} options={repositories.map((info) => ({ value: info.root, label: `${repoLabel(info)}${info.branch ? ` · ${info.branch}` : ""}` }))} />
        : <span className="gg-repo-name">{repoLabel(selected)}</span>}
    </div>
    <GitGraphList key={selected.root} repoPath={selected.root} currentBranch={selected.branch ?? ""} reloadKey={refreshNonce} onError={onError} onChanged={() => setRefreshNonce((value) => value + 1)} onOpenFile={(commit, file) => onOpenFile(commit, file, selected.root)} />
  </div>;
}
