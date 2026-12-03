import type { CSSProperties, ReactElement } from "react";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import { formatFileSize, type WorkspaceEntry } from "./workspaceTree";

export function WorkspaceTreeNode({ entry, depth, expanded, children, loading, error, onToggle, onRetry, onOpen, onContextMenu, renderChildren }: {
  entry: WorkspaceEntry;

  depth: number;
  expanded: boolean;
  children: WorkspaceEntry[];
  loading: boolean;
  error: string | null;
  onToggle: () => void;
  onRetry: () => void;
  onOpen: (button: HTMLButtonElement) => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  renderChildren: (entries: WorkspaceEntry[], depth: number) => ReactElement[];
}) {
  const extension = entry.extension ?? entry.name.split(".").pop() ?? "file";
  return <div className="workspace-tree-node" role="treeitem" aria-level={depth + 1} aria-expanded={entry.isDir ? expanded : undefined}>
    <div className={`workspace-tree-row ${entry.isDir ? "directory" : "file"}`} style={{ paddingLeft: 6 + depth * 16, "--tree-guide-width": `${depth * 16}px`, "--tree-branch-start": `${depth * 16 - 1}px` } as CSSProperties} onContextMenu={entry.isDir ? onContextMenu : undefined}>
      {entry.isDir ? <button className="workspace-tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`} aria-expanded={expanded} onClick={onToggle} type="button"><ChevronGlyph open={expanded} /></button> : <span className="workspace-tree-toggle-spacer" />}
      {entry.isDir ? <button className="workspace-tree-entry" onClick={onToggle} title={entry.path} type="button"><span className="workspace-tree-file-icon folder" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M1.75 4.5a1 1 0 0 1 1-1h3.1l1.4 1.5h5.9a1 1 0 0 1 1 1v6.4H1.75z" /></svg></span><span className="workspace-tree-name">{entry.name}</span></button> : <button className="workspace-tree-entry" onClick={(event) => onOpen(event.currentTarget)} title={entry.path} type="button"><span className={`workspace-tree-file-icon ext-${extension.replace(/[^a-z0-9]/gi, "").toLowerCase()}`} aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg></span><span className="workspace-tree-name">{entry.name}</span><span className="workspace-tree-size">{entry.size === null ? "" : formatFileSize(entry.size)}</span></button>}
    </div>
    {entry.isDir && expanded && <div className="workspace-tree-children" role="group">
      {loading && <div className="workspace-tree-message" style={{ paddingLeft: 25 + depth * 12 }}>Loading folder…</div>}
      {error && <div className="workspace-tree-error" style={{ paddingLeft: 25 + depth * 12 }}><span>{error}</span><button onClick={onRetry} type="button">Retry</button></div>}
      {!loading && !error && children.length === 0 && <div className="workspace-tree-message" style={{ paddingLeft: 25 + depth * 12 }}>This folder is empty.</div>}
      {renderChildren(children, depth + 1)}
    </div>}
  </div>;
}
