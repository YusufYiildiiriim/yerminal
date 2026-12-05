import { useEffect, useRef } from "react";
import type { CloseChoice } from "./closeApps";

type Props = { text: string; onChoose: (choice: CloseChoice) => void };

/** Close confirmation shown while hosted apps are open. Same look as the git confirm dialog. */
export function CloseAppsDialog({ text, onChoose }: Props) {
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    keepRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onChoose("cancel");
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onChoose]);

  return <div className="git-confirm-backdrop">
    <section className="git-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="close-apps-title" aria-describedby="close-apps-description">
      <div className="git-confirm-heading">
        <span aria-hidden="true">×</span>
        <div>
          <h2 id="close-apps-title">Close Yerminal?</h2>
          <p id="close-apps-description">{text}</p>
        </div>
      </div>
      <footer>
        <button type="button" className="git-confirm-danger" onClick={() => onChoose("close-apps")}>Close apps</button>
        <button ref={keepRef} type="button" onClick={() => onChoose("keep-apps")}>Keep apps open</button>
        <button type="button" onClick={() => onChoose("cancel")}>Cancel</button>
      </footer>
    </section>
  </div>;
}
