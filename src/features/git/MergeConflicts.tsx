import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { GitCard } from "./GitCard";
import { baseName } from "./changeTree";
import "./merge-conflicts.css";

/** Where the pieces of the merge UI go. A slot that is not mounted yet (or not on this tab) hides its piece. */
export type MergeSlots = {
  /** The Abort merge button, in the repository action row. */
  abort: HTMLElement | null;
  /** The disabled/enabled Commit merge box, under the section tabs. */
  commit: HTMLElement | null;
  /** The Conflicts group, above the Merged group. */
  conflicts: HTMLElement | null;
};

type Props = {
  repoPath: string;
  merging: boolean;
  conflicts: string[];
  onChanged: () => void;
  onError: (message: string) => void;
  onOpenFile: (relativePath: string) => void;
  /** Without slots every piece renders inline inside the card. */
  slots?: MergeSlots;
};

/**
 * Merge-in-progress card, the Commit merge box, Abort merge (with its confirmation) and the group of conflicted
 * files, each with "ours", "theirs" and "mark resolved" actions. Nothing renders outside a merge.
 */
export function MergeConflicts({ repoPath, merging, conflicts, onChanged, onError, onOpenFile, slots }: Props) {
  const [busy, setBusy] = useState(false);
  const [confirmAbort, setConfirmAbort] = useState(false);
  if (!merging && conflicts.length === 0) return null;

  const place = (slot: HTMLElement | null | undefined, node: ReactNode): ReactNode => (slots && slot ? createPortal(node, slot) : null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (reason) {
      onError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const resolve = (file: string, side: "ours" | "theirs" | "merged") =>
    run(async () => { await invoke("git_resolve_conflict", { path: repoPath, filePath: file, side }); });

  const commitMerge = () => run(async () => {
    const message = (await invoke<string>("git_merge_message", { path: repoPath })) || "Merge";
    const id = await invoke<string>("git_commit_staged", { path: repoPath, message });
    onError(`Created merge commit ${id.slice(0, 7)}`);
  });

  const abortMerge = () => run(async () => {
    await invoke("git_merge_abort", { path: repoPath });
    setConfirmAbort(false);
    onError("Merge aborted");
  });

  const abortButton = <button type="button" className="merge-abort" aria-label="Abort merge…" disabled={busy || confirmAbort} onClick={() => setConfirmAbort(true)}>{slots ? "Abort merge" : "Abort merge…"}</button>;
  const commitButton = <button type="button" className="merge-primary" disabled={busy || conflicts.length > 0} onClick={() => void commitMerge()}>Commit merge</button>;

  return <>
    <section className="merge-panel" aria-label="Merge in progress">
      <header className="merge-heading">
        <strong>{conflicts.length > 0 ? "Merge has conflicts" : "Merge in progress"}</strong>
        <span>{conflicts.length > 0 ? `Resolve ${conflicts.length} ${conflicts.length === 1 ? "file" : "files"}, then commit the merge.` : "All conflicts resolved"}</span>
      </header>
      {merging && !slots && <div className="merge-actions">{commitButton}{!confirmAbort && abortButton}</div>}
      {merging && confirmAbort && <div className="merge-confirm" role="alert">
        Abort and discard the merge?
        <button type="button" className="merge-danger" disabled={busy} onClick={() => void abortMerge()}>Abort merge</button>
        <button type="button" onClick={() => setConfirmAbort(false)}>Keep</button>
      </div>}
      {!slots && conflicts.length > 0 && conflictList()}
    </section>
    {merging && place(slots?.abort, abortButton)}
    {merging && place(slots?.commit, <div className="merge-commit-box">
      <div className="merge-commit-note" aria-live="polite">{conflicts.length > 0 ? "Resolve conflicts to commit" : "Ready to commit the merge"}</div>
      {commitButton}
    </div>)}
    {conflicts.length > 0 && place(slots?.conflicts, <GitCard label="Conflicts" title="Conflicts" count={conflicts.length}>{conflictList()}</GitCard>)}
  </>;

  function conflictList() {
    return <ul className="merge-files" aria-label="Conflicted files">
      {conflicts.map((file) => <li key={file} className="merge-file">
        <button type="button" className="merge-path" title={`Open ${file} to edit the conflict`} aria-label={`Open ${file}`} onClick={() => onOpenFile(file)}>
          <svg className="change-file-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
          <span className="merge-path-name">
            <span className="merge-path-base">{baseName(file)}</span>
            {file.includes("/") && <span className="merge-path-dir">{file.slice(0, file.lastIndexOf("/"))}</span>}
          </span>
          <span className="change-kind conflicted" aria-hidden="true">C</span>
        </button>
        <span className="merge-file-actions">
          <button type="button" aria-label={`Take ours for ${file}`} title="Keep the version from the current branch" disabled={busy} onClick={() => void resolve(file, "ours")}>Ours</button>
          <button type="button" aria-label={`Take theirs for ${file}`} title="Use the version from the merged branch" disabled={busy} onClick={() => void resolve(file, "theirs")}>Theirs</button>
          <button type="button" aria-label={`Mark ${file} as resolved`} title="Accept the file as edited" disabled={busy} onClick={() => void resolve(file, "merged")}>Resolved</button>
        </span>
      </li>)}
    </ul>;
  }
}
