import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import { LoadingState } from "../../components/LoadingState";
import { BranchPicker } from "./BranchPicker";
import { GitCard } from "./GitCard";
import { HistorySection } from "./HistorySection";
import { MergeConflicts } from "./MergeConflicts";
import { OutgoingCommits } from "./OutgoingCommits";
import { SyncBar } from "./SyncBar";
import { CommitBox } from "./CommitBox";
import { VirtualRows } from "./VirtualRows";
import { baseName, buildChangeTree, flattenTree, type FlatTreeRow } from "./changeTree";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { readCollapsedRepos, repoExpansionKey, setRepoExpanded, writeCollapsedRepos } from "./repoExpansion";
import type { StatusFailKind } from "./statusRefreshScheduler";
import { useGitStatusRefresh } from "./useGitStatusRefresh";
import type { RepositoryInfo } from "./repositoryEntries";

/** Identifies the branch, state, HEAD commit and upstream commit; the branch, outgoing and history reads depend on it. */
function dependentsSignature(info: RepositoryInfo): string {
  return [info.branch, info.state, info.headOid ?? "", info.upstreamOid ?? ""].join("\u0000");
}

export type FileChange = { path: string; kind: string; staged: boolean; unstaged: boolean };
/** What the discard confirmation names: one file (old single-file command) or a folder / all changes (batched command). */
type DiscardTarget = { label: string; paths: string[]; single: boolean };

export function GitRepositoryChanges({ repoInfo, refreshNonce, onBranchChanged, onOpenDiff, onOpenFile, onOpenCommitFile, onError }: { repoInfo: RepositoryInfo; refreshNonce: number; onBranchChanged: () => void; onOpenDiff: (root: string, change: FileChange, staged: boolean) => void; onOpenFile: (root: string, relativePath: string) => void; onOpenCommitFile: (root: string, commit: CommitInfo, file: CommitFileChange) => void; onError: (message: string) => void }) {
  const repoPath = repoInfo.root;
  const [changes, setChanges] = useState<FileChange[]>([]);
  /** The commit draft lives in a ref: typing never re-renders this component or its change rows. */
  const draftRef = useRef("");
  const [fileAction, setFileAction] = useState<{ path: string; action: string } | null>(null);
  const [discardTarget, setDiscardTarget] = useState<DiscardTarget | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const expansionKey = repoExpansionKey(repoPath);
  const [expanded, setExpanded] = useState(() => !readCollapsedRepos().has(expansionKey));
  const [syncNonce, setSyncNonce] = useState(0);
  const [changeView, setChangeView] = useState<"list" | "tree">(() => {
    try { return localStorage.getItem("yerminal.git-change-view") === "tree" ? "tree" : "list"; } catch { return "list"; }
  });
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [aheadCount, setAheadCount] = useState(0);
  const [branchCreateRequest, setBranchCreateRequest] = useState(0);
  /** False until this repository's own status has come back (success or failure): its card shows a loading line until then. */
  const [statusLoaded, setStatusLoaded] = useState(false);
  /** The reason git_status failed, or null. A failed read shows an error line and a retry instead of counts. */
  const [statusError, setStatusError] = useState<string | null>(null);
  const stagedChanges = changes.filter((change) => change.staged);
  const unstagedChanges = changes.filter((change) => change.unstaged);
  const conflictedPaths = changes.filter((change) => change.kind === "conflicted").map((change) => change.path);

  /** Last applied branch/state; the remote, outgoing and history reads re-run only when it changes (or a commit forces it). */
  const headSignatureRef = useRef<string | null>(null);
  /** Set by a commit: its dependents re-read even when the branch is unchanged. */
  const forceDependentsRef = useRef(false);
  // A branch or ref change re-reads only this repository, not every card through the parent's refreshNonce.
  // The live value lives in a ref too, so the status and the branch read can finish in either order without
  // one of them comparing against a stale branch.
  const [liveInfo, setLiveInfo] = useState<RepositoryInfo | null>(null);
  const liveRef = useRef<RepositoryInfo | null>(null);
  const propInfoRef = useRef(repoInfo);
  propInfoRef.current = repoInfo;
  /** Counts branch reads; a read that started before a repo change, a parent re-read, or unmount is stale. */
  const branchReadSeqRef = useRef(0);
  useEffect(() => { liveRef.current = null; setLiveInfo(null); branchReadSeqRef.current++; }, [repoInfo.branch, repoInfo.state, repoInfo.headOid, repoInfo.upstreamOid]);
  useEffect(() => () => { branchReadSeqRef.current++; }, [repoPath]);
  const current = liveInfo ?? repoInfo;
  /**
   * Bumps the remote, outgoing, and history reads once per distinct branch, state, HEAD and upstream. A commit moves
   * HEAD and a pull or push moves the upstream, so those signatures change without a force. A ref event that leaves
   * both unchanged bumps nothing. Either read may call this, in any order.
   */
  const syncDependents = useCallback((info: RepositoryInfo, force = false) => {
    const signature = dependentsSignature(info);
    if (!force && signature === headSignatureRef.current) return;
    headSignatureRef.current = signature;
    setSyncNonce((value) => value + 1);
  }, []);
  const refreshOwnBranch = useCallback(() => {
    const sequence = ++branchReadSeqRef.current;
    void invoke<RepositoryInfo>("git_repository_info", { path: repoPath })
      .then((info) => {
        // Only the latest branch read may write; an older read that resolves last is dropped.
        if (sequence !== branchReadSeqRef.current || !info?.root) return;
        liveRef.current = info;
        setLiveInfo(info);
        syncDependents(info);
      })
      .catch(() => {});
  }, [repoPath, syncDependents]);
  const applyStatus = useCallback((next: FileChange[]) => {
    setChanges(next);
    setStatusError(null);
    setStatusLoaded(true);
    if (forceDependentsRef.current) {
      forceDependentsRef.current = false;
      headSignatureRef.current = null;
    }
    syncDependents(liveRef.current ?? propInfoRef.current);
  }, [syncDependents]);
  const failStatus = useCallback((message: string, kind: StatusFailKind) => {
    setChanges([]);
    setStatusError(message);
    // Timeouts and busy reads stay inline (error line and Try again); only other rejections also toast.
    if (kind === "error") onError(message);
    setStatusLoaded(true);
  }, [onError]);
  // Watcher, focus, and action triggers all go through one scheduler per repository (at most one git_status in flight).
  const { requestNow: refresh } = useGitStatusRefresh<FileChange[]>({
    repoPath,
    read: () => invoke<FileChange[]>("git_status", { path: repoPath }),
    apply: applyStatus,
    fail: failStatus,
    onHeadChanged: refreshOwnBranch,
  });

  const runFileAction = async (action: "stage" | "unstage", filePath: string) => {
    if (!repoPath || !repoInfo || fileAction) return;
    const command = action === "stage" ? "git_stage_file" : "git_unstage_file";
    setFileAction({ path: filePath, action });
    try {
      await invoke<void>(command, { path: repoPath, filePath });
      await refresh();
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
    }
  };

  const runFolderAction = async (action: "stage" | "unstage", filePaths: string[]) => {
    if (!repoPath || !repoInfo || fileAction || filePaths.length === 0) return;
    // One batched backend call per folder or group action; the single-file row keeps its own command.
    const command = action === "stage" ? "git_stage_paths" : "git_unstage_paths";
    setFileAction({ path: "*", action });
    try {
      await invoke<void>(command, { path: repoPath, filePaths });
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
      await refresh();
    }
  };

  /** Discards unstaged worktree changes for the target; the single-file row keeps its old command. */
  const runDiscard = async (target: DiscardTarget) => {
    if (!repoPath || !repoInfo || fileAction || target.paths.length === 0) return;
    setFileAction({ path: target.single ? target.paths[0] : "*", action: "discard" });
    try {
      if (target.single) await invoke<void>("git_discard_worktree_file", { path: repoPath, filePath: target.paths[0] });
      else await invoke<void>("git_discard_worktree_files", { path: repoPath, filePaths: target.paths });
    } catch (reason) {
      onError(String(reason));
    } finally {
      setFileAction(null);
      await refresh();
    }
  };

  const chooseChangeView = (view: "list" | "tree") => {
    setChangeView(view);
    try { localStorage.setItem("yerminal.git-change-view", view); } catch { /* preference only */ }
  };
  const toggleDir = (key: string) => setCollapsedDirs((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  /** Commits the staged changes; resolves true when the commit was made, so the box can clear its message. */
  const commitStaged = async (message: string): Promise<boolean> => {
    if (!repoPath || !repoInfo || stagedChanges.length === 0 || !message.trim() || isCommitting) return false;
    setIsCommitting(true);
    try {
      const commitId = await invoke<string>("git_commit_staged", { path: repoPath, message });
      draftRef.current = "";
      forceDependentsRef.current = true;
      await refresh();
      onError(`Created commit ${commitId.slice(0, 7)}`);
      return true;
    } catch (reason) {
      onError(String(reason));
      return false;
    } finally {
      setIsCommitting(false);
    }
  };

  useEffect(() => { void refresh(); }, [refresh, refreshNonce]);
  useEffect(() => { draftRef.current = ""; setDiscardTarget(null); }, [repoPath]);

  const renderChangeRow = (change: FileChange, staged: boolean, depth = -1) => <div className="change-row" key={`${staged ? "staged" : "unstaged"}:${change.path}`}>
    <button className="change-main-row" onClick={() => onOpenDiff(repoInfo.root, change, staged)} type="button" title={change.path} style={depth >= 0 ? { paddingLeft: 13 + depth * 12 } : undefined}>
      <span className={`change-kind ${change.kind}`}>{change.kind === "modified" ? "M" : change.kind === "deleted" ? "D" : change.kind === "untracked" ? "?" : change.kind === "renamed" ? "R" : "A"}</span>
      <span className="change-path" title={change.path}>{depth >= 0 ? baseName(change.path) : change.path}</span>
      {staged && <span className="change-badge">S</span>}
      {!staged && <span className="change-badge unstaged">U</span>}
    </button>
    <div className="change-row-actions">
      <button className={`change-action ${staged ? "unstage" : "stage"}`} aria-label={`${staged ? "Unstage" : "Stage"} ${change.path}`} title={`${staged ? "Unstage" : "Stage"} change`} disabled={Boolean(fileAction)} onClick={() => void runFileAction(staged ? "unstage" : "stage", change.path)} type="button">
        <span aria-hidden="true">{fileAction?.path === change.path && fileAction.action === (staged ? "unstage" : "stage") ? "…" : staged ? "−" : "+"}</span>
      </button>
      {!staged && <button className="change-action discard" aria-label={`Discard working tree changes to ${change.path}`} title="Discard working tree changes" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: change.path, paths: [change.path], single: true })} type="button"><span aria-hidden="true">↶</span></button>}
    </div>
  </div>;

  const renderDirRow = (node: Extract<FlatTreeRow<FileChange>, { kind: "dir" }>["node"], staged: boolean, depth: number) => {
    const key = `${staged ? "s" : "u"}:${node.path}`;
    const open = !collapsedDirs.has(key);
    const verb = staged ? "Unstage" : "Stage";
    return <div className="change-dir-row" style={{ paddingLeft: 8 + depth * 12 }}>
      <button className="change-dir-toggle" type="button" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} folder ${node.path}`} title={node.path} onClick={() => toggleDir(key)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        <span className="change-dir-name">{node.name}</span>
        <span className="change-dir-count">{node.files.length}</span>
      </button>
      <div className="change-dir-actions">
        <button className={`change-action ${staged ? "unstage" : "stage"}`} type="button" aria-label={`${verb} all changes in ${node.path}`} title={`${verb} all changes in this folder`} disabled={Boolean(fileAction)} onClick={() => void runFolderAction(staged ? "unstage" : "stage", node.files.map((file) => file.path))}><span aria-hidden="true">{staged ? "−" : "+"}</span></button>
        {!staged && <button className="change-action discard" type="button" aria-label={`Discard all changes in ${node.path}`} title="Discard all changes in this folder" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: node.path, paths: node.files.map((file) => file.path), single: false })}><span aria-hidden="true">↶</span></button>}
      </div>
    </div>;
  };
  /** The rows a change group shows, in display order: a flat list, or the folder tree with collapsed folders folded. */
  const groupRows = (items: FileChange[], staged: boolean): FlatTreeRow<FileChange>[] => changeView === "tree"
    ? flattenTree(buildChangeTree(items), (node) => !collapsedDirs.has(`${staged ? "s" : "u"}:${node.path}`))
    : items.map((change) => ({ kind: "file", depth: -1, change }));
  const renderChangeGroup = (items: FileChange[], staged: boolean) => {
    const rows = groupRows(items, staged);
    const keyOf = (row: FlatTreeRow<FileChange>) => row.kind === "dir" ? `dir:${staged ? "s" : "u"}:${row.node.path}` : `file:${staged ? "s" : "u"}:${row.change.path}`;
    return <VirtualRows count={rows.length} rowKey={(index) => keyOf(rows[index])} renderRow={(index) => {
      const row = rows[index];
      return row.kind === "dir" ? renderDirRow(row.node, staged, row.depth) : renderChangeRow(row.change, staged, row.depth);
    }} />;
  };

  const repoName = repoInfo.root.split(/[\\/]/).filter(Boolean).pop() ?? repoInfo.root;
  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    writeCollapsedRepos(setRepoExpanded(readCollapsedRepos(), expansionKey, next));
  };

  return <section className={`git-repository-section${expanded ? " is-expanded" : ""}`}>
    <header className="git-repository-heading">
      <button className="git-repository-toggle" aria-expanded={expanded} onClick={toggleExpanded} type="button" title={repoInfo.root}>
        <span className="git-repository-chevron" aria-hidden="true"><ChevronGlyph open={expanded} /></span>
        <span className="git-repository-name"><strong>{repoName}</strong></span>
        {statusLoaded && !statusError && <span className="git-repository-counts">{stagedChanges.length} staged · {unstagedChanges.length} changes{aheadCount > 0 ? ` · ↑${aheadCount}` : ""}</span>}
      </button>
    </header>
    <div className="git-repository-body" hidden={!expanded}>
      <div className="git-action-row">
        <div className="git-repository-branch-row"><span className="git-action-label">Branch</span><BranchPicker repoPath={repoPath} currentBranch={current.branch} onChanged={onBranchChanged} onError={onError} createRequest={branchCreateRequest} showCreate={false} /></div>
        <SyncBar repoPath={repoPath} refreshKey={syncNonce + refreshNonce} onChanged={onBranchChanged} onError={onError} onAheadChange={setAheadCount} onNewBranch={() => setBranchCreateRequest((value) => value + 1)} onRefresh={onBranchChanged} view={changeView} onViewChange={chooseChangeView} />
      </div>
      {!statusLoaded && <LoadingState label="Loading changes…" centered />}
      {statusError && <div className="git-status-error" role="alert" title={statusError}>
        <span>Could not read changes</span>
        <button type="button" onClick={() => void refresh()}>Try again</button>
      </div>}
      {statusLoaded && stagedChanges.length > 0 && <CommitBox key={repoPath} draft={draftRef.current} stagedCount={stagedChanges.length} busy={isCommitting || Boolean(fileAction)} committing={isCommitting} onDraftChange={(message) => { draftRef.current = message; }} onCommit={commitStaged} />}
      {statusLoaded && stagedChanges.length === 0 && changes.length > 0 && <div className="git-commit-min">Stage a change to commit</div>}
      {statusLoaded && <MergeConflicts repoPath={repoPath} merging={current.state === "merge in progress"} conflicts={conflictedPaths} onChanged={onBranchChanged} onError={onError} onOpenFile={(relativePath) => onOpenFile(repoInfo.root, relativePath)} />}
      <div className="git-cards">
        {statusLoaded && stagedChanges.length > 0 && <GitCard label="Staged changes" title="Staged Changes" count={stagedChanges.length} action={<button className="change-action unstage" type="button" aria-label="Unstage all changes" title="Unstage all changes" disabled={Boolean(fileAction)} onClick={() => void runFolderAction("unstage", stagedChanges.map((change) => change.path))}><span aria-hidden="true">−</span></button>}>{renderChangeGroup(stagedChanges, true)}</GitCard>}
        {statusLoaded && unstagedChanges.length > 0 && <GitCard label="Changes" title="Changes" count={unstagedChanges.length} action={<><button className="change-action stage" type="button" aria-label="Stage all changes" title="Stage all changes" disabled={Boolean(fileAction)} onClick={() => void runFolderAction("stage", unstagedChanges.map((change) => change.path))}><span aria-hidden="true">+</span></button><button className="change-action discard" type="button" aria-label="Discard all changes" title="Discard all changes" disabled={Boolean(fileAction)} onClick={() => setDiscardTarget({ label: "All changes", paths: unstagedChanges.map((change) => change.path), single: false })}><span aria-hidden="true">↶</span></button></>}>{renderChangeGroup(unstagedChanges, false)}</GitCard>}
        <OutgoingCommits repoPath={repoPath} refreshKey={syncNonce + refreshNonce} onError={onError} onOpenFile={(commit, file) => onOpenCommitFile(repoInfo.root, commit, file)} />
      </div>
      <HistorySection repoPath={repoPath} repoKey={expansionKey} branch={repoInfo.branch} headKey={dependentsSignature(current)} onError={onError} onOpenFile={(commit, file) => onOpenCommitFile(repoInfo.root, commit, file)} />
      {discardTarget && createPortal(
        <div className="git-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDiscardTarget(null); }}>
          <section className="git-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="discard-title" aria-describedby="discard-description">
            <div className="git-confirm-heading"><span aria-hidden="true">↶</span><div><h2 id="discard-title">Discard working tree changes?</h2><p id="discard-description">This permanently removes the unstaged version. Staged content is kept.</p></div></div>
            <code className="git-confirm-path" title={discardTarget.label}>{discardTarget.label}</code>
            {!discardTarget.single && <p className="git-confirm-count">{discardTarget.paths.length} {discardTarget.paths.length === 1 ? "file" : "files"}</p>}
            <footer><button type="button" onClick={() => setDiscardTarget(null)}>Cancel</button><button className="git-confirm-danger" type="button" disabled={Boolean(fileAction)} onClick={() => { const target = discardTarget; setDiscardTarget(null); void runDiscard(target); }}>Discard changes</button></footer>
          </section>
        </div>,
        document.body,
      )}
    </div>
  </section>;
}
