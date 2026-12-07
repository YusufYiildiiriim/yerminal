import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CommitFileChange, CommitInfo } from "./gitTypes";
import { changeKindLetter, formatFullDate, formatRelativeTime } from "./gitGraphFormat";
import { layoutGraphLanes, type LaneRow } from "./graphLanes";
import { LoadingState } from "../../components/LoadingState";
import "./git-graph.css";

export const GRAPH_PAGE_SIZE = 30;
/** The label the backend gives a detached HEAD; it is not a branch name, so history reads HEAD instead. */
const DETACHED_LABEL = "(detached HEAD)";
/** Width of one lane column in pixels, and the lane colours in order (theme tokens, see git-graph.css). */
const LANE_PX = 12;
const LANE_COLORS = ["var(--theme-accent)", "var(--text-green)", "var(--text-amber)", "var(--text-muted)"];
const MAX_LANE_COLUMNS = 8;

type CommitDetails = { files: CommitFileChange[]; loading: boolean; error: string | null };

type Props = {
  repoPath: string;
  /** The checked-out branch; the list shows its history. */
  currentBranch?: string;
  reloadKey?: number;
  onError: (message: string) => void;
  onOpenFile: (commit: CommitInfo, file: CommitFileChange) => void;
  /** Called after Checkout or Create branch moved HEAD, so the panel reloads the branch and its list. */
  onChanged?: () => void;
};

/** Branch and tag names on a commit, as the reference shows them: a local branch, a remote-tracking branch, or a tag. */
export function refKind(name: string): "tag" | "remote" | "local" {
  if (name.startsWith("tag: ")) return "tag";
  return name.startsWith("origin/") ? "remote" : "local";
}
export function refLabel(name: string): string {
  return name.startsWith("tag: ") ? name.slice("tag: ".length) : name;
}

/** Up to two initials of the author's name, as the reference's author badge shows them. */
export function authorInitials(author: string): string {
  return author.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join("");
}

/** Commits match the filter by message, author or hash prefix; an empty filter keeps every commit. */
export function matchesFilter(commit: CommitInfo, filter: string): boolean {
  const query = filter.trim().toLowerCase();
  if (!query) return true;
  return commit.message.toLowerCase().includes(query)
    || commit.author.toLowerCase().includes(query)
    || commit.id.toLowerCase().startsWith(query);
}

/**
 * Git Graph's commit list: one flat list of the checked-out branch, filtered as the user types. A commit opens in
 * place to show author, date, parent and its changed files; a file opens that commit's diff in the editor.
 */
export function GitGraphList({ repoPath, currentBranch = "", reloadKey = 0, onError, onOpenFile, onChanged }: Props) {
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, CommitDetails>>({});
  const [filter, setFilter] = useState("");
  /** The open "Create branch" form: which commit it starts from and the name typed so far. */
  const [branchDraft, setBranchDraft] = useState<{ commitId: string; name: string } | null>(null);
  /** Why the last create-branch attempt failed; shown in the form, which stays open. */
  const [branchError, setBranchError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const requestRef = useRef(0);
  const detailsRequestRef = useRef(0);
  const repoPathRef = useRef(repoPath);
  repoPathRef.current = repoPath;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const historyBranch = currentBranch && currentBranch !== DETACHED_LABEL ? currentBranch : "";
  const loadPage = async (skip: number) => {
    if (!repoPath || !isTauri()) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const branchArgs = historyBranch ? { branch: historyBranch } : {};
      const page = await invoke<CommitInfo[]>("git_history", { path: repoPath, skip, limit: GRAPH_PAGE_SIZE + 1, ...branchArgs });
      if (requestId !== requestRef.current) return;
      const list = Array.isArray(page) ? page : [];
      setCommits((current) => (skip === 0 ? [] : current).concat(list.slice(0, GRAPH_PAGE_SIZE)));
      setHasMore(list.length > GRAPH_PAGE_SIZE);
    } catch (reason) {
      if (requestId !== requestRef.current) return;
      setError(String(reason));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };

  // A new repository, branch or refresh starts the list again from the top; details of the old list are dropped.
  useEffect(() => {
    setCommits([]);
    setHasMore(false);
    setOpenId(null);
    setDetails({});
    void loadPage(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPath, currentBranch, reloadKey]);

  const loadDetails = async (commit: CommitInfo) => {
    const requestedPath = repoPathRef.current;
    if (!requestedPath || !isTauri()) return;
    const requestId = ++detailsRequestRef.current;
    setDetails((current) => ({ ...current, [commit.id]: { files: [], loading: true, error: null } }));
    try {
      const response = await invoke<CommitFileChange[]>("git_commit_files", { path: requestedPath, commitId: commit.id });
      if (repoPathRef.current !== requestedPath) return;
      setDetails((current) => ({ ...current, [commit.id]: { files: Array.isArray(response) ? response : [], loading: false, error: null } }));
    } catch (reason) {
      if (repoPathRef.current !== requestedPath) return;
      setDetails((current) => ({ ...current, [commit.id]: { files: [], loading: false, error: String(reason) } }));
      if (requestId === detailsRequestRef.current) onErrorRef.current(String(reason));
    }
  };

  const toggleCommit = (commit: CommitInfo, event?: MouseEvent) => {
    event?.preventDefault();
    if (openId === commit.id) {
      if (event?.type !== "contextmenu") setOpenId(null);
      return;
    }
    setOpenId(commit.id);
    const known = details[commit.id];
    if (!known || known.error) void loadDetails(commit);
  };

  const copyHash = (commit: CommitInfo) => {
    void navigator.clipboard?.writeText(commit.id).catch(() => {});
  };

  /** Moves HEAD to the commit (detached). A failure shows in the panel's error channel and HEAD stays put. */
  const checkoutCommit = async (commit: CommitInfo) => {
    if (!repoPath || moving) return;
    setMoving(true);
    try {
      await invoke("git_checkout_commit", { path: repoPath, commitId: commit.id });
      onChangedRef.current?.();
    } catch (reason) {
      onErrorRef.current(String(reason));
    } finally {
      setMoving(false);
    }
  };

  /** Creates the typed branch from the commit and checks it out. The form closes only when the branch exists. */
  const createBranch = async (commit: CommitInfo, name: string) => {
    if (!repoPath || moving || name.trim() === "") return;
    setMoving(true);
    setBranchError(null);
    try {
      await invoke("git_create_branch", { path: repoPath, name: name.trim(), from: commit.id, checkout: true });
      setBranchDraft(null);
      onChangedRef.current?.();
    } catch (reason) {
      setBranchError(String(reason));
    } finally {
      setMoving(false);
    }
  };

  const renderFiles = (commit: CommitInfo) => {
    const state = details[commit.id];
    if (!state || state.loading) return <LoadingState label="Loading changed files…" centered />;
    if (state.error) return <div className="gb-note gb-error" role="alert"><span>{state.error}</span> <button type="button" className="gb-retry" onClick={() => void loadDetails(commit)}>Retry</button></div>;
    if (state.files.length === 0) return <div className="gb-note">No files changed in this commit.</div>;
    return <ul className="gb-files" aria-label={`Changed files in ${commit.shortId}`}>
      {state.files.map((file) => {
        const letter = changeKindLetter(file.kind);
        const name = file.path.split(/[\\/]/).pop() ?? file.path;
        const folder = file.path.slice(0, Math.max(0, file.path.length - name.length - 1));
        return <li key={file.path}>
          <button type="button" className="gb-file" aria-label={file.path} onClick={() => onOpenFile(commit, file)}>
            <span className={`k ${letter}`} aria-hidden="true">{letter}</span>
            <span className="n">{name}</span>
            {folder && <span className="d">{folder}</span>}
            <span className="gg-stat" aria-hidden="true">+{file.additions ?? 0} −{file.deletions ?? 0}</span>
          </button>
        </li>;
      })}
    </ul>;
  };

  const renderDetails = (commit: CommitInfo) => {
    const lines = commit.message.split(/\r?\n/);
    const subject = lines[0] ?? "";
    const body = lines.slice(1).join("\n").trim();
    const state = details[commit.id];
    const count = state && !state.loading && !state.error ? state.files.length : null;
    const parent = commit.parents[0];
    return <section className="gb-detail" aria-label={`Details for ${subject}`}>
      {body && <p className="gb-detail-body">{body}</p>}
      <dl className="gg-detail-meta">
        <div><dt>Author</dt><dd>{commit.author}</dd></div>
        <div><dt>Date</dt><dd>{formatFullDate(commit.timestamp)}</dd></div>
        <div><dt>Parent</dt><dd><code>{parent ? parent.slice(0, 7) : "none"}</code></dd></div>
      </dl>
      <div className="gb-detail-files-head"><span>{count === null ? "Changed files" : `Changed files (${count})`}</span></div>
      {renderFiles(commit)}
      <div className="gg-actions">
        <button type="button" className="gg-action" onClick={() => copyHash(commit)}>Copy hash</button>
        <button type="button" className="gg-action" disabled={moving} onClick={() => void checkoutCommit(commit)}>Checkout</button>
        <button type="button" className="gg-action" disabled={moving} onClick={() => setBranchDraft({ commitId: commit.id, name: "" })}>Create branch</button>
      </div>
      {branchDraft?.commitId === commit.id && <form className="gg-branch-form" onSubmit={(event) => { event.preventDefault(); void createBranch(commit, branchDraft.name); }}>
        <input type="text" aria-label="Branch name" placeholder="Branch name" value={branchDraft.name} onChange={(event) => setBranchDraft({ commitId: commit.id, name: event.currentTarget.value })} />
        <button type="submit" className="gg-action" disabled={moving || branchDraft.name.trim() === ""}>Create</button>
        <button type="button" className="gg-action" onClick={() => { setBranchDraft(null); setBranchError(null); }}>Cancel</button>
        {branchError && <div className="gb-note gb-error" role="alert"><span>{branchError}</span></div>}
      </form>}
    </section>;
  };

  // Lanes are laid out over every loaded commit, so a filter hides rows without shifting the columns.
  const laneRows = useMemo(() => layoutGraphLanes(commits), [commits]);
  const laneById = useMemo(() => new Map<string, LaneRow>(laneRows.map((row) => [row.id, row])), [laneRows]);
  const laneColumns = Math.max(1, Math.min(MAX_LANE_COLUMNS, ...laneRows.map((row) => row.width)));

  /** The graph column of one commit: its open lines above and below, the merge curves, and the dot. */
  const renderLanes = (row: LaneRow | undefined) => {
    if (!row) return null;
    const x = (index: number) => index * LANE_PX + LANE_PX / 2;
    const color = (index: number) => LANE_COLORS[index % LANE_COLORS.length];
    const width = laneColumns * LANE_PX;
    return <>
      <svg className="gg-lanes" width={width} height="100%" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {row.before.map((id, index) => id !== null && index < MAX_LANE_COLUMNS && <line key={`t${index}`} x1={x(index)} x2={x(index)} y1="0" y2="50" stroke={color(index)} />)}
        {row.after.map((id, index) => id !== null && index < MAX_LANE_COLUMNS && <line key={`b${index}`} x1={x(index)} x2={x(index)} y1="50" y2="100" stroke={color(index)} />)}
        {row.joins.filter((index) => index !== row.lane && index < MAX_LANE_COLUMNS).map((index) => <path key={`j${index}`} d={`M ${x(row.lane)} 50 C ${x(row.lane)} 75 ${x(index)} 75 ${x(index)} 100`} fill="none" stroke={color(index)} />)}
      </svg>
      <span className="gg-dot" style={{ left: x(Math.min(row.lane, MAX_LANE_COLUMNS - 1)), background: row.joins.length > 1 ? "var(--text-green)" : color(row.lane) }} aria-hidden="true" />
    </>;
  };

  if (!repoPath) return <div className="g-empty-repo"><h2>History unavailable</h2><p>Open a Git repository to browse its commit graph.</p></div>;

  const visible = commits.filter((commit) => matchesFilter(commit, filter));

  return <div className="gg-list-wrap">
    <div className="gg-filter">
      <input type="text" aria-label="Filter commits" placeholder="Filter commits" value={filter} onChange={(event) => setFilter(event.currentTarget.value)} />
    </div>
    {error && commits.length === 0 && <div className="gb-note gb-error" role="alert"><span>{error}</span> <button type="button" className="gb-retry" onClick={() => void loadPage(0)}>Retry</button></div>}
    {loading && commits.length === 0 && !error && <LoadingState label="Loading commits…" centered />}
    {!loading && !error && commits.length === 0 && <div className="gb-note">No commits</div>}
    {commits.length > 0 && <ul className="gb-commits gg-commits" aria-label={`Commits on ${historyBranch || "HEAD"}`}>
      {visible.map((commit) => {
        const open = openId === commit.id;
        const subject = commit.message.split(/\r?\n/)[0] ?? "";
        return <li key={commit.id} className={open ? "open" : undefined}>
          <button type="button" className={`gb-commit gg-commit${open ? " on" : ""}`} style={{ paddingLeft: laneColumns * LANE_PX + 10 }} aria-expanded={open} aria-description={formatFullDate(commit.timestamp)} onClick={(event) => toggleCommit(commit, event)} onContextMenu={(event) => toggleCommit(commit, event)}>
            {renderLanes(laneById.get(commit.id))}
            <span className="gb-msg" title={subject}>{subject}</span>
            <span className="gb-sub"><span className="gb-hash">{commit.shortId.slice(0, 7)}</span><span aria-hidden="true">·</span><span className="gb-time">{formatRelativeTime(commit.timestamp)}</span><span className="gg-author" title={commit.author}>{authorInitials(commit.author)}</span></span>
            {commit.branches.length > 0 && <span className="gg-refs">{commit.branches.map((name) => <span key={name} className={`gg-ref is-${refKind(name)}`}>{refLabel(name)}</span>)}</span>}
          </button>
          {open && renderDetails(commit)}
        </li>;
      })}
      {visible.length === 0 && commits.length > 0 && <li className="gb-note">No commits match “{filter.trim()}”.</li>}
    </ul>}
    {error && commits.length > 0 && <div className="gb-note gb-error" role="alert"><span>{error}</span></div>}
    {hasMore && <div className="gg-more-wrap"><button type="button" className="gb-more" disabled={loading} onClick={() => void loadPage(commits.length)}>{loading ? "Loading…" : "Load more"}</button></div>}
  </div>;
}
