import { useEffect, useRef, useState } from "react";
import { ChevronGlyph } from "../../components/ChevronGlyph";
import "./repo-select.css";

export type RepoOption = { value: string; label: string };

/** Themed repository dropdown for Git Graph: a button that opens a listbox, replacing the native select. */
export function RepoSelect({ options, value, onChange, label }: { options: RepoOption[]; value: string; onChange: (value: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return <div className="repo-select" ref={rootRef}>
    <button type="button" className="repo-select-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={label} title={current?.value} onClick={() => setOpen((v) => !v)}>
      <span className="repo-select-label">{current?.label}</span>
      <span className="repo-select-chev"><ChevronGlyph open={open} /></span>
    </button>
    {open && <ul className="repo-select-list" role="listbox" aria-label={label}>
      {options.map((option) => <li key={option.value} role="option" aria-selected={option.value === value}>
        <button type="button" className={`repo-select-option${option.value === value ? " is-selected" : ""}`} title={option.value} onClick={() => { setOpen(false); onChange(option.value); }}>{option.label}</button>
      </li>)}
    </ul>}
  </div>;
}
