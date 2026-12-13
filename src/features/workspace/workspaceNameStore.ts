import { useSyncExternalStore } from "react";

export type WorkspaceNameOptions = {
  /** Dialog heading, for example "New workspace" or "Rename workspace". */
  title: string;
  /** Text already in the name field. */
  initialName: string;
  /** Label of the confirming button, for example "Create" or "Rename". */
  confirmLabel: string;
};

export type WorkspaceNameRequest = WorkspaceNameOptions & { resolve: (name: string | null) => void };

// One pending name request at a time. A newer request resolves the older one as cancelled.
let pending: WorkspaceNameRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Asks for a workspace name in the app's own dialog. Resolves with the trimmed name, or null when cancelled. */
export function askWorkspaceName(options: WorkspaceNameOptions): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    pending?.resolve(null);
    pending = { ...options, resolve };
    emit();
  });
}

/** Ends the pending request with the name (null = cancelled); called by the dialog's buttons, Enter and Escape. */
export function answerWorkspaceName(name: string | null) {
  const request = pending;
  if (!request) return;
  pending = null;
  emit();
  request.resolve(name);
}

export function useWorkspaceNameRequest(): WorkspaceNameRequest | null {
  return useSyncExternalStore(subscribe, () => pending);
}
