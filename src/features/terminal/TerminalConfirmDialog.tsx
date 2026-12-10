import { useEffect, useRef } from "react";
import { answerTerminalConfirm, useTerminalConfirmRequest } from "./terminalConfirm";
import "./terminal-confirm.css";

// Close warning for terminals, groups and the window. Keep is focused first, so Enter never stops a process by accident.
// Escape keeps the terminal and its process running.
export function TerminalConfirmDialog() {
  const request = useTerminalConfirmRequest();
  const keepRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  // While open: Tab stays inside the dialog, Escape declines. On close, focus returns to the element focused before it opened.
  useEffect(() => {
    if (!request) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keepRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        answerTerminalConfirm(false);
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []);
      if (buttons.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      const last = buttons.length - 1;
      const next = event.shiftKey ? (index <= 0 ? last : index - 1) : (index === -1 || index === last ? 0 : index + 1);
      buttons[next].focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [request]);

  if (!request) return null;
  return <div className="terminal-confirm-backdrop">
    <section ref={dialogRef} className="terminal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="terminal-confirm-title" aria-describedby="terminal-confirm-message">
      <h2 id="terminal-confirm-title">{request.title}</h2>
      <p id="terminal-confirm-message">{request.message}</p>
      <footer>
        <button ref={keepRef} type="button" onClick={() => answerTerminalConfirm(false)}>{request.cancelLabel ?? "Keep"}</button>
        <button className="terminal-confirm-danger" type="button" onClick={() => answerTerminalConfirm(true)}>{request.confirmLabel}</button>
      </footer>
    </section>
  </div>;
}
