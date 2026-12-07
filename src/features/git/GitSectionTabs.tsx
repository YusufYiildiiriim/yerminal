import type { KeyboardEvent } from "react";
import "./git-sections.css";

export type GitSection = "changes" | "outgoing" | "history";

const SECTIONS: { id: GitSection; label: string }[] = [
  { id: "changes", label: "Changes" },
  { id: "outgoing", label: "Outgoing" },
  { id: "history", label: "History" },
];

/**
 * The Changes | Outgoing | History segment of a repository. Only the selected section renders below it,
 * so the list under the segment is the one list and the one scroll. Counts show only where they mean something.
 */
export function GitSectionTabs({ value, changeCount, outgoingCount, panelId, onChange }: { value: GitSection; changeCount: number; outgoingCount: number; panelId: string; onChange: (section: GitSection) => void }) {
  const countOf = (id: GitSection): number | null => id === "changes" ? changeCount : id === "outgoing" ? outgoingCount : null;
  /** Arrow keys step and wrap; Home and End jump to the first and last tab, as the WAI tabs pattern asks. */
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = SECTIONS.findIndex((section) => section.id === value);
    const last = SECTIONS.length - 1;
    const target = event.key === "ArrowRight" ? (index + 1) % SECTIONS.length
      : event.key === "ArrowLeft" ? (index - 1 + SECTIONS.length) % SECTIONS.length
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : -1;
    if (target < 0) return;
    event.preventDefault();
    const next = SECTIONS[target].id;
    onChange(next);
    document.getElementById(`git-section-tab-${next}`)?.focus();
  };

  return <div className="git-section-tabs" role="tablist" aria-label="Git Changes sections">
    {SECTIONS.map((section) => {
      const count = countOf(section.id);
      const selected = section.id === value;
      return <button
        key={section.id}
        id={`git-section-tab-${section.id}`}
        type="button"
        role="tab"
        aria-selected={selected}
        aria-controls={panelId}
        tabIndex={selected ? 0 : -1}
        className={`git-section-tab${selected ? " is-selected" : ""}`}
        onClick={() => onChange(section.id)}
        onKeyDown={move}
      >{count === null ? section.label : `${section.label} (${count})`}</button>;
    })}
  </div>;
}
