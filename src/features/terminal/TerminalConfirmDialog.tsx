import { useEffect, useRef } from "react";
import { answerTerminalConfirm, useTerminalConfirmRequest, type TerminalConfirmOptions } from "./terminalConfirm";
import "./terminal-confirm.css";

// Close warning for terminals, groups and the window. Escape keeps the terminal and its process running.
export function TerminalConfirmDialog() {
  const request = useTerminalConfirmRequest();
  return request && <ConfirmDialog request={request} danger onAnswer={answerTerminalConfirm} />;
}

// A yes or no question. The declining button is focused first, so Enter never confirms by accident. Escape declines.
// `request` and `onAnswer` must keep their identity while the question is open.
export function ConfirmDialog({ request, danger = false, onAnswer }: { request: TerminalConfirmOptions; danger?: boolean; onAnswer: (confirmed: boolean) => void }) {
  const keepRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  // While open: Tab stays inside the dialog, Escape declines. On close, focus returns to the element focused before it opened.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keepRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onAnswer(false);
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
  }, [request, onAnswer]);

  return <div className="terminal-confirm-backdrop">
    <section ref={dialogRef} className="terminal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="terminal-confirm-title" aria-describedby="terminal-confirm-message">
      <h2 id="terminal-confirm-title">{request.title}</h2>
      <p id="terminal-confirm-message">{request.message}</p>
      <footer>
        <button ref={keepRef} type="button" onClick={() => onAnswer(false)}>{request.cancelLabel ?? "Keep"}</button>
        <button className={danger ? "terminal-confirm-danger" : undefined} type="button" onClick={() => onAnswer(true)}>{request.confirmLabel}</button>
      </footer>
    </section>
  </div>;
}
