import { useSyncExternalStore } from "react";

// Cursor position of each mounted editor tab, so the stage footer can show "Ln X, Col Y" for the active tab.
export type EditorCursor = { line: number; column: number };
let cursors = new Map<string, EditorCursor>();
const listeners = new Set<() => void>();
const emit = () => { cursors = new Map(cursors); listeners.forEach((listener) => listener()); };

export function reportEditorCursor(tabId: string, cursor: EditorCursor | null): void {
  const current = cursors.get(tabId);
  if (!cursor) { if (current) { cursors.delete(tabId); emit(); } return; }
  if (current && current.line === cursor.line && current.column === cursor.column) return;
  cursors.set(tabId, cursor);
  emit();
}

export function useEditorCursor(tabId: string | null): EditorCursor | null {
  const snapshot = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => cursors);
  return tabId ? snapshot.get(tabId) ?? null : null;
}
