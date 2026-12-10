import { useState, type KeyboardEvent } from "react";

/**
 * The commit message box. It owns the message text so typing re-renders only this box, not the change rows.
 * The parent keeps the draft in a ref (`draft` is read once on mount, `onDraftChange` reports each keystroke
 * without re-rendering the parent), so the draft survives the box being hidden and shown again.
 * Ctrl+Enter commits, as the reference placeholder says.
 */
export function CommitBox({ draft, stagedCount, busy, committing, onDraftChange, onCommit }: { draft: string; stagedCount: number; busy: boolean; committing: boolean; onDraftChange: (message: string) => void; onCommit: (message: string) => Promise<boolean> }) {
  const [message, setMessage] = useState(draft);
  const canCommit = !busy && stagedCount > 0 && message.trim().length > 0;

  const change = (next: string) => {
    setMessage(next);
    onDraftChange(next);
  };
  const submit = async () => {
    if (!canCommit) return;
    if (await onCommit(message)) change("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  };

  return <section className="git-commit-box" aria-label="Commit staged changes">
    <textarea aria-label="Commit message" placeholder="Message (Ctrl+Enter to commit)" rows={2} maxLength={65536} value={message} onChange={(event) => change(event.currentTarget.value)} onKeyDown={onKeyDown} />
    <button className="git-commit-button" onClick={() => void submit()} disabled={!canCommit} type="button"><span className="git-commit-label">{committing ? "Committing…" : `Commit ${stagedCount} staged`}</span></button>
  </section>;
}
