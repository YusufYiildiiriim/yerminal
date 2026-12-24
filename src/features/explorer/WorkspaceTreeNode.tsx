import type { CSSProperties } from "react";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import { formatFileSize, type ExplorerMessageTone, type WorkspaceEntry } from "./workspaceTree";
import { FOLDER_GLYPH_PATH } from "./entrySearch";
import "./explorer-ember.css";

/** One tree entry. Rows are flat: children are sibling rows, not nested inside this node. */
export function WorkspaceTreeNode({ entry, depth, expanded, selected = false, onToggle, onOpen, onContextMenu }: {
  entry: WorkspaceEntry;
  depth: number;
  expanded: boolean;
  /** Marks the folder a search revealed. */
  selected?: boolean;
  onToggle: () => void;
  onOpen: (button: HTMLButtonElement) => void;
  onContextMenu?: (event: React.MouseEvent) => void;
}) {
  const extension = entry.extension ?? entry.name.split(".").pop() ?? "file";
  return <div className="workspace-tree-node" role="treeitem" aria-level={depth + 1} aria-expanded={entry.isDir ? expanded : undefined} aria-selected={selected || undefined} data-tree-key={entry.path}>
    <div className={`workspace-tree-row ${entry.isDir ? "directory" : "file"}${selected ? " selected" : ""}`} style={{ paddingLeft: 6 + depth * 16, "--tree-guide-width": `${depth * 16}px`, "--tree-branch-start": `${depth * 16 - 1}px` } as CSSProperties} onContextMenu={entry.isDir ? onContextMenu : undefined}>
      {entry.isDir ? <button className="workspace-tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`} aria-expanded={expanded} onClick={onToggle} type="button"><ChevronGlyph open={expanded} /></button> : <span className="workspace-tree-toggle-spacer" />}
      {entry.isDir ? <button className="workspace-tree-entry" onClick={onToggle} title={entry.path} type="button"><span className="workspace-tree-file-icon folder" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d={FOLDER_GLYPH_PATH} /></svg></span><span className="workspace-tree-name">{entry.name}</span></button> : <button className="workspace-tree-entry" onClick={(event) => onOpen(event.currentTarget)} title={entry.path} type="button"><span className={`workspace-tree-file-icon ext-${extension.replace(/[^a-z0-9]/gi, "").toLowerCase()}`} aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg></span><span className="workspace-tree-name">{entry.name}</span><span className="workspace-tree-size">{entry.size === null ? "" : formatFileSize(entry.size)}</span></button>}
    </div>
  </div>;
}

/** Status line under an expanded folder: loading, a load error with Retry, or an empty folder. */
export function WorkspaceTreeMessage({ rowKey, tone, depth, error, onRetry }: {
  rowKey: string;
  tone: ExplorerMessageTone;
  /** Depth of the folder the line belongs to; root-level lines (0) keep the default indent. */
  depth: number;
  error?: string;
  onRetry: () => void;
}) {
  const indent: CSSProperties | undefined = depth > 0 ? { paddingLeft: 25 + depth * 12 } : undefined;
  if (tone === "error") return <div className="workspace-tree-error" data-tree-key={rowKey} style={indent}><span>{error}</span><button onClick={onRetry} type="button">Retry</button></div>;
  return <div className="workspace-tree-message" data-tree-key={rowKey} style={indent}>{tone === "loading" ? "Loading folder…" : "This folder is empty."}</div>;
}
