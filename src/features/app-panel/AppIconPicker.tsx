import { useEffect, useRef } from "react";
import { APP_ICONS, appIconById, railInitialsOf } from "./appIcons";

const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };

export interface PickerApp { id: string; name: string; icon?: string | null }

/**
 * The icon picker for one app: its initials or one of the marks. It floats near the app's row
 * in the selection (right-click a row) and closes on Escape or an outside press.
 */
export function AppIconPicker({ app, anchor, onPick, onClose }: {
  app: PickerApp;
  anchor: { top: number; left: number };
  onPick: (iconId: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("[aria-checked='true']")?.focus();
    const onPointer = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  const current = appIconById(app.icon)?.id ?? null;
  return <div ref={ref} className="app-icon-picker" role="menu" aria-label={`Icon for ${app.name}`} style={{ top: anchor.top, left: anchor.left }}>
    <div className="app-icon-picker-title">{app.name}</div>
    <div className="app-icon-picker-grid">
      <button type="button" role="menuitemradio" aria-checked={current === null} aria-label="Initials" title="Initials" onClick={() => onPick(null)}>
        <span className="app-panel-row-mark">{railInitialsOf(app.name)}</span>
      </button>
      {APP_ICONS.map((icon) => <button key={icon.id} type="button" role="menuitemradio" aria-checked={current === icon.id} aria-label={icon.label} title={icon.label} onClick={() => onPick(icon.id)}>
        <svg {...iconProps} aria-hidden="true">{icon.paths.map((d) => <path key={d} d={d} />)}</svg>
      </button>)}
    </div>
  </div>;
}
