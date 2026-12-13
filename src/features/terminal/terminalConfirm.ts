import { useSyncExternalStore } from "react";

export type TerminalConfirmOptions = {
  title: string;
  message: string;
  /** The destructive choice, for example "Stop terminal" or "Close group". */
  confirmLabel: string;
  cancelLabel?: string;
};

export type TerminalConfirmRequest = TerminalConfirmOptions & { resolve: (confirmed: boolean) => void };

// One pending close confirmation at a time. A newer request resolves the older one as declined.
let pending: TerminalConfirmRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function askTerminalConfirm(options: TerminalConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    pending?.resolve(false);
    pending = { ...options, resolve };
    emit();
  });
}

/** Ends the pending request with the answer; called by the dialog's buttons and Escape. */
export function answerTerminalConfirm(confirmed: boolean) {
  const request = pending;
  if (!request) return;
  pending = null;
  emit();
  request.resolve(confirmed);
}

export function useTerminalConfirmRequest(): TerminalConfirmRequest | null {
  return useSyncExternalStore(subscribe, () => pending);
}
