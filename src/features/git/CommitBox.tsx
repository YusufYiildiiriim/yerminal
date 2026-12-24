import type { KeyboardEvent } from "react";
import { clearCommittedDraft, setCommitDraft, useCommitDraft } from "./commitDrafts";

/**
 * The commit message box. It owns the message text so typing re-renders only this box, not the change rows.
 * The draft is stored per repository in `commitDrafts`, so it survives the box being unmounted and shown again.
 * Ctrl+Enter commits, as the reference placeholder says.
 */
export function CommitBox({ repoPath, stagedCount, busy, committing, onCommit }: { repoPath: string; stagedCount: number; busy: boolean; committing: boolean; onCommit: (message: string) => Promise<boolean> }) {
  const message = useCommitDraft(repoPath);
  const canCommit = !busy && stagedCount > 0 && message.trim().length > 0;

  const submit = async () => {
    if (!canCommit) return;
    if (await onCommit(message)) clearCommittedDraft(repoPath, message);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  };

  return <section className="git-commit-box" aria-label="Commit staged changes">
    <textarea aria-label="Commit message" placeholder="Message (Ctrl+Enter to commit)" rows={2} maxLength={65536} value={message} onChange={(event) => setCommitDraft(repoPath, event.currentTarget.value)} onKeyDown={onKeyDown} />
    <button className="git-commit-button" onClick={() => void submit()} disabled={!canCommit} type="button"><span className="git-commit-label">{committing ? "Committing…" : `Commit ${stagedCount} staged`}</span></button>
  </section>;
}
