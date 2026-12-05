import { useState } from "react";

/**
 * The commit message box. It owns the message text so typing re-renders only this box, not the change rows.
 * The parent keeps the draft in a ref (`draft` is read once on mount, `onDraftChange` reports each keystroke
 * without re-rendering the parent), so the draft survives the box being hidden and shown again.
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

  return <section className="git-commit-box" aria-label="Commit staged changes">
    <textarea aria-label="Commit message" placeholder="Message (required)" rows={2} maxLength={65536} value={message} onChange={(event) => change(event.currentTarget.value)} />
    <button className="git-commit-button" onClick={() => void submit()} disabled={!canCommit} type="button"><span aria-hidden="true">✓</span><span className="git-commit-label">{committing ? "Committing…" : "Commit staged"}</span><small>{stagedCount}</small></button>
  </section>;
}
