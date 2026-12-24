import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { directoriesAffectedBy, expandWithinRoots, isWorkspaceItemMissing, type WorkspaceEntry } from "./workspaceTree";
import { useTreeReveal, type TreeRevealRequest } from "./useTreeReveal";

const ignoreHandled = () => {};

export function useWorkspaceTree({ folders, activePath, collapseOtherFolders, refreshRequest, revealRequest = null, onRevealHandled = ignoreHandled }: { folders: string[]; activePath: string; collapseOtherFolders: boolean; refreshRequest: { root: string; path: string; nonce: number } | null; revealRequest?: TreeRevealRequest | null; onRevealHandled?: () => void }) {
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [entriesByPath, setEntriesByPath] = useState<Record<string, WorkspaceEntry[]>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [errorsByPath, setErrorsByPath] = useState<Record<string, string>>({});
  const loadedPathsRef = useRef(new Set<string>());
  const pendingPathsRef = useRef(new Map<string, Promise<WorkspaceEntry[] | null>>());
  const treeGenerationRef = useRef(0);
  const metaByPathRef = useRef(new Map<string, { root: string; parentPath: string | null }>());
  const expandedPathsRef = useRef(expandedPaths);
  const folderSignature = folders.join("\u0000");

  useEffect(() => {
    expandedPathsRef.current = expandedPaths;
  }, [expandedPaths]);

  // Silently removes a tree entry that no longer exists on disk, together
  // with its cached state, so the tree mirrors the disk without an error.
  const dropMissingPath = useCallback((path: string) => {
    const meta = metaByPathRef.current.get(path);
    metaByPathRef.current.delete(path);
    loadedPathsRef.current.delete(path);
    pendingPathsRef.current.delete(path);
    setEntriesByPath((current) => {
      const next = { ...current };
      if (meta?.parentPath && next[meta.parentPath]) {
        next[meta.parentPath] = next[meta.parentPath].filter((entry) => entry.path !== path);
      }
      delete next[path];
      return next;
    });
    setExpandedPaths((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setLoadingPaths((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setErrorsByPath((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
  }, []);

  // Resolves to the listing, or null when there is none (already loaded, failed or outdated).
  const loadDirectory = useCallback((root: string, path: string, options: { parentPath?: string; force?: boolean } = {}): Promise<WorkspaceEntry[] | null> => {
    if (!isTauri()) {
      setErrorsByPath((current) => ({ ...current, [path]: "File browsing is available in the desktop app." }));
      return Promise.resolve(null);
    }
    const running = pendingPathsRef.current.get(path);
    if (running) return running;
    if (!options.force && loadedPathsRef.current.has(path)) return Promise.resolve(null);
    const generation = treeGenerationRef.current;
    metaByPathRef.current.set(path, { root, parentPath: options.parentPath ?? null });
    setLoadingPaths((current) => ({ ...current, [path]: true }));
    setErrorsByPath((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    const load = async () => {
      try {
        const entries = await invoke<WorkspaceEntry[]>("list_workspace_directory", { root, path });
        if (generation !== treeGenerationRef.current) return null;
        setEntriesByPath((current) => ({ ...current, [path]: entries }));
        loadedPathsRef.current.add(path);
        return entries;
      } catch (reason) {
        if (generation !== treeGenerationRef.current) return null;
        if (isWorkspaceItemMissing(reason) && options.parentPath) {
          dropMissingPath(path);
          return null;
        }
        setErrorsByPath((current) => ({ ...current, [path]: String(reason) }));
        return null;
      } finally {
        pendingPathsRef.current.delete(path);
        if (generation === treeGenerationRef.current) setLoadingPaths((current) => ({ ...current, [path]: false }));
      }
    };
    const pending = load();
    pendingPathsRef.current.set(path, pending);
    return pending;
  }, [dropMissingPath]);

  // Re-reads every currently expanded directory so the tree reflects disk
  // changes that happened outside the app (focus regain, fs watcher events).
  const refreshExpandedDirectories = useCallback(() => {
    for (const [path, expanded] of Object.entries(expandedPathsRef.current)) {
      if (!expanded) continue;
      const meta = metaByPathRef.current.get(path);
      void loadDirectory(meta?.root ?? path, path, { force: true, parentPath: meta?.parentPath ?? undefined });
    }
  }, [loadDirectory]);

  // Re-reads only the expanded folders that contain one of the changed paths.
  const refreshChangedDirectories = useCallback((changedPaths: string[]) => {
    for (const path of directoriesAffectedBy(changedPaths, expandedPathsRef.current)) {
      const meta = metaByPathRef.current.get(path);
      void loadDirectory(meta?.root ?? path, path, { force: true, parentPath: meta?.parentPath ?? undefined });
    }
  }, [loadDirectory]);

  useEffect(() => {
    treeGenerationRef.current += 1;
    loadedPathsRef.current.clear();
    pendingPathsRef.current.clear();
    metaByPathRef.current.clear();
    setExpandedPaths({});
    setEntriesByPath({});
    setLoadingPaths({});
    setErrorsByPath({});
  }, [folderSignature]);

  // Watch the workspace roots so external changes (deletes, renames, creates
  // from other apps) refresh the tree without manual interaction.
  useEffect(() => {
    if (!isTauri() || folders.length === 0) return;
    void invoke("watch_workspace_roots", { roots: folders }).catch(() => {});
  }, [folderSignature]);

  useEffect(() => {
    if (!activePath || !folders.includes(activePath)) return;
    setExpandedPaths((current) => collapseOtherFolders ? { [activePath]: true } : ({ ...current, [activePath]: true }));
    void loadDirectory(activePath, activePath);
  }, [activePath, collapseOtherFolders, folderSignature, loadDirectory]);

  const toggleDirectory = useCallback((root: string, path: string, parentPath: string | null) => {
    const expand = !expandedPaths[path];
    setExpandedPaths((current) => {
      if (!expand) return { ...current, [path]: false };
      return expandWithinRoots(current, root, [path], collapseOtherFolders);
    });
    // Re-read on every expand so a folder that disappeared or changed while
    // collapsed is reconciled with the disk before its children are shown.
    if (expand) void loadDirectory(root, path, { force: true, parentPath: parentPath ?? undefined });
  }, [collapseOtherFolders, expandedPaths, loadDirectory]);

  useEffect(() => {
    if (!refreshRequest) return;
    void loadDirectory(refreshRequest.root, refreshRequest.path, { force: true });
  }, [loadDirectory, refreshRequest]);

  // Runs after the reset and active-folder effects above, so a request that arrives with a new panel is kept.
  const reveal = useTreeReveal({ request: revealRequest, folders, collapseOtherFolders, loadDirectory, setExpandedPaths, onHandled: onRevealHandled });

  // The backend batches raw fs events; a single trailing refresh per burst is
  // enough since every refresh re-reads the current disk state.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    let debounceTimer: number | undefined;
    let pendingChangedPaths = new Set<string>();
    const scheduleRefresh = (changedPaths: string[]) => {
      for (const path of changedPaths) pendingChangedPaths.add(path);
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        const batch = [...pendingChangedPaths];
        pendingChangedPaths = new Set<string>();
        refreshChangedDirectories(batch);
      }, 250);
    };
    void (async () => {
      try {
        const unlistenFsChanged = await listen<string[]>("workspace-fs-changed", (event) => {
          if (event.payload.length > 0) scheduleRefresh(event.payload);
        });
        if (cancelled) {
          unlistenFsChanged();
          return;
        }
        unlisteners.push(unlistenFsChanged);
        const unlistenFocus = await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
          if (focused) refreshExpandedDirectories();
        });
        if (cancelled) {
          unlistenFocus();
          return;
        }
        unlisteners.push(unlistenFocus);
      } catch {
        // Refresh listeners are best effort; expand-time re-reads still cover
        // the core reconciliation.
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [refreshChangedDirectories, refreshExpandedDirectories]);
  return { expandedPaths, entriesByPath, loadingPaths, errorsByPath, loadedPathsRef, loadDirectory, toggleDirectory, reveal };
}
