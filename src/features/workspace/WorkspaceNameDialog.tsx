import { useEffect, useId, useRef, useState } from "react";
import { answerWorkspaceName, useWorkspaceNameRequest } from "./workspaceNameStore";
import "./workspace-name-dialog.css";

// Name field for a new or renamed workspace (workspace-switcher reference: New workspace card). Enter creates, Escape cancels.
// The name field is focused and selected on open; Tab stays inside the dialog.
export function WorkspaceNameDialog() {
  const request = useWorkspaceNameRequest();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (!request) return;
    setDraft(request.initialName);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [request]);

  if (!request) return null;
  const name = draft.trim();
  const submit = () => {
    if (name) answerWorkspaceName(name);
  };

  return <div className="workspace-name-backdrop">
    <form
      className="workspace-name-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onSubmit={(event) => { event.preventDefault(); submit(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        answerWorkspaceName(null);
      }}
    >
      <h2 id={titleId}>{request.title}</h2>
      <label className="workspace-name-field">
        <span>Name</span>
        <input ref={inputRef} type="text" autoComplete="off" maxLength={60} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} />
      </label>
      <footer>
        <button type="button" onClick={() => answerWorkspaceName(null)}>Cancel</button>
        <button className="workspace-name-confirm" type="submit" disabled={!name}>{request.confirmLabel}</button>
      </footer>
    </form>
  </div>;
}
