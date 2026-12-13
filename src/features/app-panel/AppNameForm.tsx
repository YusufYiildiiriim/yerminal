import { useEffect, useRef, type FormEvent } from "react";
import { createPortal } from "react-dom";

/** Longest name the backend accepts. */
export const MAX_APP_NAME = 60;

/** Longest argument text the backend accepts (characters). */
export const MAX_APP_ARGS = 1024;

/** The app's name and arguments, typed after Add or Edit. The program file is never shown as editable. */
export function AppNameForm({ title, exeName, draft, draftArgs, onDraft, onDraftArgs, onSubmit, onCancel }: {
  /** Heading of the dialog ("Edit app", "Add app"). */
  title: string;
  /** The program file of an app being edited (empty when adding, or when there is none to show). */
  exeName: string;
  draft: string;
  draftArgs: string;
  onDraft: (value: string) => void;
  onDraftArgs: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  // Theme tokens live on .app-shell[data-theme], so the dialog portals inside it; body is the fallback.
  const host = document.querySelector<HTMLElement>(".app-shell") ?? document.body;
  return createPortal(
    <div className="app-panel-name-backdrop">
    <form
      className="app-panel-name-form"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-panel-name-title"
      onSubmit={onSubmit}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); } }}
    >
      <h2 id="app-panel-name-title" className="app-panel-name-title">{title}</h2>
      {exeName && <p className="app-panel-name-file" title="The program cannot be changed here; remove the app and add it again to use another file">{exeName}</p>}
      <div className="app-panel-name-field">
        <span className="app-panel-name-label" aria-hidden="true">Name</span>
        <input
          className="app-panel-name-input"
          type="text"
          aria-label="App name"
          value={draft}
          maxLength={MAX_APP_NAME}
          ref={nameRef}
          onChange={(event) => onDraft(event.target.value)}
        />
      </div>
      <div className="app-panel-name-field">
        <span className="app-panel-name-label">Arguments (optional)</span>
        <input
          className="app-panel-name-input"
          type="text"
          aria-label="App arguments"
          placeholder="-avd Medium_Phone"
          value={draftArgs}
          maxLength={MAX_APP_ARGS}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onDraftArgs(event.target.value)}
        />
        <span className="app-panel-name-help">Passed to the app as plain text, no shell</span>
      </div>
      <div className="app-panel-name-actions">
        <button className="app-panel-name-button" type="submit" disabled={draft.trim() === ""}>Save</button>
        <button className="app-panel-name-button" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
    </div>,
    host,
  );
}
