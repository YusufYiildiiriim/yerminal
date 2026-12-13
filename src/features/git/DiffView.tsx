import { useMemo, useRef, useState } from "react";
import { DEFAULT_LANGUAGES, type EditorLanguageId } from "../editor/editorLanguages";
import type { ThemeId } from "../settings/SettingsDialog";
import { MonacoDiffView } from "./MonacoDiffView";
import { planDiffEditor, type DiffVersions } from "./diffEditorModel";
import "./git-sections.css";

type DiffLineKind = "added" | "removed" | "hunk" | "meta" | "context";
/** Side by side is the Changes default; Git Graph opens inline. The choice is remembered per view (modeKey). */
export type DiffMode = "side" | "inline";
const DIFF_MODE_PREFIX = "yerminal.diff-mode.";
function readDiffMode(key: string, fallback: DiffMode): DiffMode {
  try {
    const value = localStorage.getItem(DIFF_MODE_PREFIX + key);
    return value === "side" || value === "inline" ? value : fallback;
  } catch {
    return fallback;
  }
}
function writeDiffMode(key: string, mode: DiffMode): void {
  try { localStorage.setItem(DIFF_MODE_PREFIX + key, mode); } catch { /* preference only */ }
}
type InlineItem = { kind: "hunk"; content: string; hidden: number } | { kind: "anchor" } | { kind: "line"; line: NonNullable<CodeSide> };
/** One column: removed lines, then added lines, unchanged lines once. Hunk headers and hidden runs stay in order. */
function toInlineItems(rows: DisplayRow[]): InlineItem[] {
  const items: InlineItem[] = [];
  for (const row of rows) {
    if (row.kind === "anchor") items.push({ kind: "anchor" });
    else if (row.kind === "hunk") items.push({ kind: "hunk", content: row.content, hidden: row.hidden });
    else if (row.kind === "code") {
      const { old, current } = row;
      if (old && old.kind === "removed") items.push({ kind: "line", line: old });
      if (current && current.kind === "added") items.push({ kind: "line", line: current });
      if (old && current && old.kind === "context") items.push({ kind: "line", line: current });
    }
  }
  return items;
}
type DiffRow = { kind: DiffLineKind; oldNumber: number | null; newNumber: number | null; content: string; notes?: string[] };
type CodeSide = { kind: "added" | "removed" | "context"; number: number | null; content: string; notes?: string[] } | null;
type DisplayRow = { kind: "meta"; content: string } | { kind: "hunk"; content: string; hidden: number } | { kind: "anchor" } | { kind: "code"; old: CodeSide; current: CodeSide };

const HUNK_HEADER_PATTERN = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function isMetaLine(line: string): boolean {
  return line.startsWith("diff --git ") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("\\")
    || /^(old mode|new mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to|new file mode|deleted file mode|Binary files|GIT binary patch) /.test(line);
}

function parseDiffRows(diff: string): DiffRow[] {
  const lines = diff.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const rows: DiffRow[] = [];
  let oldNumber: number | null = null;
  let newNumber: number | null = null;
  let inHunk = false;
  for (const line of lines) {
    const hunkHeader = HUNK_HEADER_PATTERN.exec(line);
    if (hunkHeader) {
      inHunk = true;
      oldNumber = Number(hunkHeader[1]);
      newNumber = Number(hunkHeader[2]);
      rows.push({ kind: "hunk", oldNumber, newNumber, content: line });
      continue;
    }
    if (line.startsWith("diff --git ")) inHunk = false;
    if (inHunk && line.startsWith("\\")) {
      const previous = rows.at(-1);
      if (previous && previous.kind !== "hunk" && previous.kind !== "meta") {
        previous.notes = [...(previous.notes ?? []), line];
        continue;
      }
    }
    if (isMetaLine(line) && !(inHunk && (line.startsWith("--- ") || line.startsWith("+++ ")))) {
      rows.push({ kind: "meta", oldNumber: null, newNumber: null, content: line });
      continue;
    }
    if (line.startsWith("+")) {
      rows.push({ kind: "added", oldNumber: null, newNumber, content: line.slice(1) });
      if (newNumber !== null) newNumber += 1;
      continue;
    }
    if (line.startsWith("-")) {
      rows.push({ kind: "removed", oldNumber, newNumber: null, content: line.slice(1) });
      if (oldNumber !== null) oldNumber += 1;
      continue;
    }
    rows.push({ kind: "context", oldNumber, newNumber, content: line.startsWith(" ") ? line.slice(1) : line });
    if (oldNumber !== null) oldNumber += 1;
    if (newNumber !== null) newNumber += 1;
  }
  return rows;
}

function pairDiffRows(rows: DiffRow[]): DisplayRow[] {
  const display: DisplayRow[] = [];
  // Next old-side line not yet shown; the gap before a hunk is the unchanged lines git left out.
  let nextOldLine = 1;
  for (let index = 0; index < rows.length;) {
    const row = rows[index];
    if (row.kind === "meta") {
      if (row.content.startsWith("diff --git ")) nextOldLine = 1;
      display.push({ kind: "meta", content: row.content });
      index += 1;
      continue;
    }
    if (row.kind === "hunk") {
      const start = row.oldNumber ?? nextOldLine;
      const hidden = Math.max(0, start - nextOldLine);
      // Every hunk leaves an invisible anchor, so Hunk n of m counts and scrolls to each hunk. A gap also shows its separator.
      display.push({ kind: "anchor" });
      if (hidden > 0) display.push({ kind: "hunk", content: row.content, hidden });
      nextOldLine = Math.max(nextOldLine, start);
      index += 1;
      continue;
    }
    if (row.kind === "context") {
      const side: CodeSide = { kind: "context", number: row.oldNumber, content: row.content, notes: row.notes };
      display.push({ kind: "code", old: side, current: { ...side, number: row.newNumber } });
      if (row.oldNumber !== null) nextOldLine = row.oldNumber + 1;
      index += 1;
      continue;
    }

    const changes: DiffRow[] = [];
    while (index < rows.length && (rows[index].kind === "added" || rows[index].kind === "removed")) {
      changes.push(rows[index]);
      if (rows[index].kind === "removed" && rows[index].oldNumber !== null) nextOldLine = (rows[index].oldNumber as number) + 1;
      index += 1;
    }
    const removed = changes.filter((change) => change.kind === "removed");
    const added = changes.filter((change) => change.kind === "added");
    for (let pairIndex = 0; pairIndex < Math.max(removed.length, added.length); pairIndex += 1) {
      const old = removed[pairIndex];
      const current = added[pairIndex];
      display.push({
        kind: "code",
        old: old ? { kind: "removed", number: old.oldNumber, content: old.content, notes: old.notes } : null,
        current: current ? { kind: "added", number: current.newNumber, content: current.content, notes: current.notes } : null,
      });
    }
  }
  return display;
}

type DiffViewProps = { defaultMode?: DiffMode; modeKey?: string; diff: string; path: string; root: string; staged: boolean; loading?: boolean; emptyMessage?: string; sideLabel?: string; summary?: string; versions?: DiffVersions | null; enabledLanguages?: readonly EditorLanguageId[]; theme?: ThemeId; fontFamily?: string; fontSize?: number };

export function DiffView({ diff, path, staged, loading = false, emptyMessage = "No diff available.", sideLabel, summary, versions, enabledLanguages = DEFAULT_LANGUAGES, theme = "obsidian", fontFamily, fontSize, defaultMode, modeKey }: DiffViewProps) {
  const rows = useMemo(() => parseDiffRows(diff), [diff]);
  // The Monaco view falls back to the patch rows for these versions if the editor cannot load.
  const [failedVersions, setFailedVersions] = useState<DiffVersions | null | undefined>(undefined);
  const monacoPlan = planDiffEditor(versions);
  const monacoDiff = monacoPlan.mode === "monaco" && failedVersions !== versions ? monacoPlan : null;
  const headerRows = rows.filter((row) => row.kind === "meta" && /^(diff --git |index |--- |\+\+\+ )/.test(row.content));
  const displayRows = pairDiffRows(rows.filter((row) => !headerRows.includes(row)));
  // Counted from the patch so the header agrees with the rows, and shows even when the editor view is used.
  const addedCount = rows.filter((row) => row.kind === "added").length;
  const removedCount = rows.filter((row) => row.kind === "removed").length;
  // Commit diffs (Git Graph, labelled with the commit) open inline; working-tree diffs (Changes) open side by side.
  const storeKey = modeKey ?? (sideLabel ? "graph" : "changes");
  const [mode, setMode] = useState<DiffMode>(() => readDiffMode(storeKey, defaultMode ?? (sideLabel ? "inline" : "side")));
  const [rawOpen, setRawOpen] = useState(false);
  const [hunkIndex, setHunkIndex] = useState(0);
  // Monaco's own change list drives the footer when the editor draws the diff; its buttons send step requests to it.
  const [monacoNav, setMonacoNav] = useState({ index: 0, total: 0 });
  const [navCommand, setNavCommand] = useState<{ direction: "next" | "previous"; nonce: number } | undefined>(undefined);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hunkCount = displayRows.filter((row) => row.kind === "anchor").length;
  const inlineItems = useMemo(() => toInlineItems(displayRows), [displayRows]);
  const chooseMode = (next: DiffMode) => { setMode(next); writeDiffMode(storeKey, next); };
  /** Moves to the previous or next hunk and scrolls its header into view (the patch rows; the editor has its own). */
  const stepChange = (direction: "next" | "previous") => {
    setNavCommand((current) => ({ direction, nonce: (current?.nonce ?? 0) + 1 }));
  };
  const moveHunk = (delta: number) => {
    const next = Math.min(Math.max(hunkIndex + delta, 0), Math.max(hunkCount - 1, 0));
    setHunkIndex(next);
    const hunks = bodyRef.current?.querySelectorAll<HTMLElement>("[data-hunk-anchor]");
    hunks?.[next]?.scrollIntoView?.({ block: "nearest" });
  };

  if (loading) return <div className="diff-view" role="region" aria-label="File diff"><div className="code-editor-message" role="status"><span className="editor-loading-indicator" /><span>Loading file changes…</span></div></div>;

  return <div className="diff-view" role="region" aria-label="File diff" tabIndex={0}>
    <div className="diff-view-strip">
      <span className="diff-view-file" title={path}>{path}</span>
      {addedCount > 0 && <span className="diff-view-stat added">+{addedCount}</span>}
      {removedCount > 0 && <span className="diff-view-stat removed">−{removedCount}</span>}
      {sideLabel && <span className="diff-view-side commit">{sideLabel}</span>}
      <div className="diff-view-tools">
        <div className="diff-view-mode" role="group" aria-label="Diff layout">
          <button type="button" className={"diff-view-mode-button" + (mode === "side" ? " is-selected" : "")} aria-pressed={mode === "side"} onClick={() => chooseMode("side")}>Side by side</button>
          <button type="button" className={"diff-view-mode-button" + (mode === "inline" ? " is-selected" : "")} aria-pressed={mode === "inline"} onClick={() => chooseMode("inline")}>Inline</button>
        </div>
        {headerRows.length > 0 && <button type="button" className="diff-view-raw-toggle" aria-expanded={rawOpen} onClick={() => setRawOpen((value) => !value)}>Raw headers</button>}
      </div>
    </div>
    {headerRows.length > 0 && rawOpen && <pre className="diff-view-raw">{headerRows.map((row) => row.content).join("\n")}</pre>}
    <div className="diff-view-body" ref={bodyRef}>
    {monacoDiff ? <MonacoDiffView key={mode} sideBySide={mode === "side"} onNavChange={setMonacoNav} navCommand={navCommand} original={monacoDiff.original} modified={monacoDiff.modified} path={path} enabledLanguages={enabledLanguages} theme={theme} fontFamily={fontFamily} fontSize={fontSize} onUnavailable={() => setFailedVersions(versions)} />
    : displayRows.length === 0 ? <div className="diff-view-empty">{emptyMessage}</div>
    : mode === "inline" ? <div className="diff-view-lines is-inline" role="table" aria-label="Inline file changes">
        {inlineItems.map((item, index) => item.kind === "anchor" ? <div className="diff-view-hunk-anchor" data-hunk-anchor aria-hidden="true" key={index} />
          : item.kind === "hunk"
          ? <div className="diff-view-line hunk" role="row" key={index}><span className="diff-view-hidden" role="cell" title={item.content}>{`··· ${item.hidden} unchanged ${item.hidden === 1 ? "line" : "lines"}`}</span></div>
          : <div className={`diff-view-line ${item.line.kind}${item.line.kind === "added" ? " has-added" : item.line.kind === "removed" ? " has-removed" : ""}`} role="row" key={index}>
            <span className="diff-view-number" aria-hidden="true">{item.line.number ?? ""}</span>
            <span className="diff-view-marker" aria-hidden="true">{item.line.kind === "added" ? "+" : item.line.kind === "removed" ? "−" : ""}</span>
            <code className="diff-view-content" role="cell">{item.line.content}</code>
          </div>)}
      </div>
    : <>
      <div className="diff-view-columns" aria-hidden="true"><span>{sideLabel ? "Parent" : staged ? "HEAD" : "Index"}</span><span>{sideLabel ? "Commit" : staged ? "Staged" : "Working tree"}</span></div>
      <div className="diff-view-lines" role="table" aria-label="Side-by-side file changes">
        {displayRows.map((row, index) => row.kind === "code"
          ? <div className={`diff-view-line ${row.old?.kind === "removed" ? "has-removed" : ""} ${row.current?.kind === "added" ? "has-added" : ""} ${row.old && !row.current ? "removed-only" : ""} ${row.current && !row.old ? "added-only" : ""}`} role="row" key={index}>
            <DiffCell side="old" value={row.old} />
            <DiffCell side="current" value={row.current} />
          </div>
          : row.kind === "anchor" ? <div className="diff-view-hunk-anchor" data-hunk-anchor aria-hidden="true" key={index} />
          : row.kind === "hunk"
          ? <div className="diff-view-line hunk" role="row" key={index}><span className="diff-view-hidden" role="cell" title={row.content}>{`··· ${row.hidden} unchanged ${row.hidden === 1 ? "line" : "lines"}`}</span></div>
          : <div className={`diff-view-line ${row.kind}`} role="row" key={index}><code className="diff-view-content" role="cell">{row.content}</code></div>)}
      </div>
    </>}
    </div>
    {(monacoDiff || displayRows.length > 0) && <footer className="diff-view-nav" role="contentinfo" aria-label="Diff navigation">
      {summary && <span className="diff-view-summary">{summary}</span>}
      {monacoDiff ? <>
        <span className="diff-view-nav-count">{monacoNav.total === 0 ? "No hunks" : `Hunk ${monacoNav.index} of ${monacoNav.total}`}</span>
        <span className="diff-view-nav-buttons">
          <button type="button" aria-label="Previous hunk" disabled={monacoNav.total === 0} onClick={() => stepChange("previous")}>↑</button>
          <button type="button" aria-label="Next hunk" disabled={monacoNav.total === 0} onClick={() => stepChange("next")}>↓</button>
        </span>
      </> : <>
        <span className="diff-view-nav-count">{hunkCount === 0 ? "No hunks" : `Hunk ${Math.min(hunkIndex + 1, hunkCount)} of ${hunkCount}`}</span>
        <span className="diff-view-nav-buttons">
          <button type="button" aria-label="Previous hunk" disabled={hunkCount === 0 || hunkIndex === 0} onClick={() => moveHunk(-1)}>↑</button>
          <button type="button" aria-label="Next hunk" disabled={hunkCount === 0 || hunkIndex >= hunkCount - 1} onClick={() => moveHunk(1)}>↓</button>
        </span>
      </>}
    </footer>}
  </div>;
}

function DiffCell({ side, value }: { side: "old" | "current"; value: CodeSide }) {
  const label = side === "old" ? "previous" : "current";
  if (!value) return <span className={`diff-view-cell ${side} empty`} role="cell"><span className="diff-view-number" /><span className="diff-view-marker" /><span className="diff-view-content" aria-label={side === "old" ? "No previous line" : "No current line"} /></span>;
  return <span className={`diff-view-cell ${side} ${value.kind}`} role="cell">
    <span className="diff-view-number" aria-hidden="true">{value.number ?? ""}</span>
    <span className="diff-view-marker" aria-hidden="true">{value.kind === "added" ? "+" : value.kind === "removed" ? "−" : ""}</span>
    <code className="diff-view-content" aria-label={`${label} ${value.kind} line`}>
      {value.content}
      {value.notes?.map((note) => <span className="diff-view-note" key={note}>{note}</span>)}
    </code>
  </span>;
}
