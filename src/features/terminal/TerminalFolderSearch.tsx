import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FOLDER_GLYPH_PATH, relativePath } from "../explorer/entrySearch";
import { useFolderSearch } from "./useFolderSearch";

type Props = {
  roots: readonly string[];
  query: string;
  onQueryChange: (query: string) => void;
  selected: string | null;
  onSelect: (path: string) => void;
  /** The folder tree, shown while the search field is empty. */
  children: ReactNode;
};

/** Search field above the folder tree. A query replaces the tree with a flat list; clearing it brings the tree back. */
export function TerminalFolderSearch({ roots, query, onQueryChange, selected, onSelect, children }: Props) {
  const listId = useId();
  const { matches, loading, error } = useFolderSearch(roots, query);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeRef = useRef<HTMLDivElement>(null);
  const searching = query.trim().length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => { setActiveIndex(0); }, [matches]);
  useEffect(() => { activeRef.current?.scrollIntoView?.({ block: "nearest" }); }, [activeIndex, matches]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    // Enter only picks a folder here; it never opens the terminal.
    if (event.key === "Enter") {
      event.preventDefault();
      const match = searching ? matches[activeIndex] : undefined;
      if (match) onSelect(match.path);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length > 0) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (index + step + matches.length) % matches.length);
    }
  };

  const status = error ?? (loading ? "Searching folders…" : matches.length === 0 ? "No matching folders" : null);

  return <>
    <input
      className="terminal-open-name"
      type="text"
      role="combobox"
      aria-label="Search folders"
      aria-autocomplete="list"
      aria-expanded={searching && matches.length > 0}
      aria-controls={listId}
      aria-activedescendant={searching && matches.length > 0 ? optionId(activeIndex) : undefined}
      autoComplete="off"
      spellCheck={false}
      placeholder="Search folders by name or path…"
      value={query}
      onChange={(event) => onQueryChange(event.currentTarget.value)}
      onKeyDown={onKeyDown}
    />
    {!searching ? <div className="terminal-open-options">{children}</div>
      : status ? <div className="terminal-open-options"><p className="terminal-open-status terminal-open-search-status" role="status">{status}</p></div>
        : <div className="terminal-open-options" id={listId} role="listbox" aria-label="Matching folders">
          {matches.map((match, index) => <div
            key={match.path}
            id={optionId(index)}
            ref={index === activeIndex ? activeRef : undefined}
            className={`terminal-open-match${index === activeIndex ? " is-active" : ""}${match.path === selected ? " is-selected" : ""}`}
            role="option"
            aria-selected={match.path === selected}
            title={match.path}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { setActiveIndex(index); onSelect(match.path); }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d={FOLDER_GLYPH_PATH} /></svg>
            <span className="terminal-open-match-path">{relativePath(match.root, match.path)}</span>
            {roots.length > 1 && match.path !== match.root && <span className="terminal-open-match-root">{match.root.split(/[\\/]/).filter(Boolean).pop()}</span>}
          </div>)}
        </div>}
  </>;
}
