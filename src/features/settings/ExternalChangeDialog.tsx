import { useEffect, useRef } from "react";
import "./external-change-dialog.css";

type Props = {
  file: string;
  onResolve: (file: string, accept: boolean) => void;
};

/**
 * A Yerminal settings file changed outside the app. Reject is focused first and Escape rejects (safe side).
 */
export function ExternalChangeDialog({ file, onResolve }: Props) {
  const rejectRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    rejectRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onResolve(file, false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [file, onResolve]);

  return <div className="external-change-backdrop">
    <section className="external-change-dialog" role="dialog" aria-modal="true" aria-labelledby="external-change-title" aria-describedby="external-change-description">
      <div className="external-change-heading">
        <h2 id="external-change-title"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></svg>Settings changed externally</h2>
        <p id="external-change-description">This settings file was changed outside Yerminal. Are you aware of this change and do you approve it?</p>
      </div>
      <div className="external-change-file"><span className="external-change-name">{file}</span></div>
      <footer className="external-change-actions">
        <button ref={rejectRef} type="button" className="external-change-reject" onClick={() => onResolve(file, false)}>Reject</button>
        <button type="button" className="external-change-accept" onClick={() => onResolve(file, true)}>Accept</button>
      </footer>
    </section>
  </div>;
}
