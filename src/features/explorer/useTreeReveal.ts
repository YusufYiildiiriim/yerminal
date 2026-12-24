import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { expandWithinRoots, isSameOrDescendantTreePath, type WorkspaceEntry } from "./workspaceTree";

/** Asks the explorer to open the tree down to a folder. A new object is a new request. */
export type TreeRevealRequest = { root: string; path: string };

type LoadDirectory = (root: string, path: string, options?: { parentPath?: string; force?: boolean }) => Promise<WorkspaceEntry[] | null>;

const isSameTreePath = (left: string, right: string) => isSameOrDescendantTreePath(left, right) && isSameOrDescendantTreePath(right, left);

/**
 * Expands every folder from the root down to the requested one, then selects it and scrolls to it.
 * A folder that is gone by then leaves its deepest remaining parent selected.
 */
export function useTreeReveal({ request, folders, collapseOtherFolders, loadDirectory, setExpandedPaths, onHandled }: {
  request: TreeRevealRequest | null;
  folders: string[];
  collapseOtherFolders: boolean;
  loadDirectory: LoadDirectory;
  setExpandedPaths: Dispatch<SetStateAction<Record<string, boolean>>>;
  onHandled: () => void;
}) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [scrollKey, setScrollKey] = useState<string | null>(null);
  const latestRef = useRef({ folders, collapseOtherFolders, onHandled });
  latestRef.current = { folders, collapseOtherFolders, onHandled };

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void (async () => {
      const root = latestRef.current.folders.find((folder) => isSameTreePath(folder, request.root));
      if (root) {
        const chain = [root];
        // Listed level by level because rows are keyed by the paths the listing returns.
        let entries = await loadDirectory(root, root, { force: true });
        while (!cancelled && entries && !isSameTreePath(chain[chain.length - 1], request.path)) {
          const child: WorkspaceEntry | undefined = entries.find((entry) => entry.isDir && isSameOrDescendantTreePath(entry.path, request.path));
          if (!child) break;
          entries = await loadDirectory(root, child.path, { force: true, parentPath: chain[chain.length - 1] });
          chain.push(child.path);
        }
        if (cancelled) return;
        const target = chain[chain.length - 1];
        setExpandedPaths((current) => expandWithinRoots(current, root, chain, latestRef.current.collapseOtherFolders));
        setSelectedPath(target);
        setScrollKey(target);
      }
      if (!cancelled) latestRef.current.onHandled();
    })();
    return () => { cancelled = true; };
  }, [loadDirectory, request, setExpandedPaths]);

  const clearScroll = useCallback(() => setScrollKey(null), []);
  /** Selection marks the revealed folder only; using another row ends it. */
  const keepSelectionOnlyFor = useCallback((path: string) => setSelectedPath((current) => (current === path ? current : null)), []);
  return { selectedPath, scrollKey, clearScroll, keepSelectionOnlyFor };
}
