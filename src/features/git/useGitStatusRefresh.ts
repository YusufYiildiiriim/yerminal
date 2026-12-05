import { useCallback, useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { usePageVisible } from "../../shell/usePageVisible";
import { classifyWatchPath } from "./repositoryWatchPath";
import { createStatusRefreshScheduler, type StatusFailKind, type StatusRefreshScheduler } from "./statusRefreshScheduler";

type Options<T> = {
  repoPath: string;
  /** Reads the repository status from the backend. */
  read: () => Promise<T>;
  /** Shows a result; called only for the latest request. */
  apply: (value: T) => void;
  /** Shows a failure or a timeout; called only for the latest request. */
  fail: (message: string, kind: StatusFailKind) => void;
  /** Called when `.git/HEAD` or a branch ref changes, so the parent re-reads the branch and history dependents. */
  onHeadChanged: () => void;
};

/**
 * Connects one repository's status reads to the fs watcher and window focus. Watcher events
 * inside the worktree and `.git/index` schedule a debounced refresh; `.git/HEAD` asks the parent
 * to re-read the branch. The scheduler is recreated only when the repository changes.
 */
export function useGitStatusRefresh<T>(options: Options<T>): { requestNow: () => void } {
  const latest = useRef(options);
  latest.current = options;
  const schedulerRef = useRef<StatusRefreshScheduler | null>(null);
  const visible = usePageVisible();
  const visibleRef = useRef(visible);
  const wasVisible = useRef(visible);

  // One refresh when the page comes back; watcher and focus events while hidden are not read.
  useEffect(() => {
    visibleRef.current = visible;
    if (visible && !wasVisible.current) schedulerRef.current?.request();
    wasVisible.current = visible;
  }, [visible]);

  useEffect(() => {
    if (!isTauri()) return;
    const scheduler = createStatusRefreshScheduler<T>({
      read: () => latest.current.read(),
      apply: (value) => latest.current.apply(value),
      fail: (message, kind) => latest.current.fail(message, kind),
    });
    schedulerRef.current = scheduler;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      try {
        const unlistenFsChanged = await listen<string[]>("workspace-fs-changed", (event) => {
          if (cancelled || !Array.isArray(event.payload)) return;
          let headMoved = false;
          let worktreeMoved = false;
          for (const path of event.payload) {
            const kind = classifyWatchPath(path, latest.current.repoPath);
            if (kind === "head" || kind === "refs") headMoved = true;
            else if (kind === "index" || kind === "worktree") worktreeMoved = true;
          }
          // Independent: a batch can hold a branch move and a file edit, and both must be handled.
          if (headMoved) latest.current.onHeadChanged();
          if ((worktreeMoved || headMoved) && visibleRef.current) scheduler.request();
        });
        if (cancelled) { unlistenFsChanged(); return; }
        unlisteners.push(unlistenFsChanged);
        const unlistenFocus = await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
          if (focused && !cancelled && visibleRef.current) scheduler.request();
        });
        if (cancelled) { unlistenFocus(); return; }
        unlisteners.push(unlistenFocus);
      } catch {
        // Watcher and focus refresh are best effort; actions and Try again still read the status.
      }
    })();

    return () => {
      cancelled = true;
      for (const unlisten of unlisteners) unlisten();
      scheduler.dispose();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [options.repoPath]);

  const requestNow = useCallback((): Promise<void> => {
    if (!isTauri() || !schedulerRef.current) return Promise.resolve();
    return schedulerRef.current.requestNow();
  }, []);

  return { requestNow };
}
