import { useId, useState, type ReactNode } from "react";
import "./git-cards.css";

type Props = {
  /** Accessible name of the card region. */
  label: string;
  /** Visible title in the header band. */
  title: string;
  count: number;
  className?: string;
  /** Optional header action (e.g. stage all), placed beside the band; it sits outside the toggle button. */
  action?: ReactNode;
  /** Open at first; the choice lasts for the session only. */
  defaultOpen?: boolean;
  children: ReactNode;
};

/**
 * A Git Changes section as a card: a header band (title, count, chevron) above a recessed body.
 * The band toggles the card; the body scrolls on its own so the panel does not grow.
 */
export function GitCard({ label, title, count, className, action, defaultOpen = true, children }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return <section className={`git-card${open ? "" : " is-collapsed"}${className ? ` ${className}` : ""}`} aria-label={label}>
    <div className="git-card-head">
      <button type="button" className="git-card-band" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
        <span className="git-card-title">{title}</span>
        <span className="git-card-count">{count}</span>
        <span className="git-card-chev" aria-hidden="true">▾</span>
      </button>
      {action && <div className="git-card-actions">{action}</div>}
    </div>
    <div id={bodyId} className="git-card-body git-card-scroll" hidden={!open}>{children}</div>
  </section>;
}
