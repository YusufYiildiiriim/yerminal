import { useEffect, useRef } from "react";
import { APP_ICONS, INITIALS_CHOICE, appIconById, railInitialsOf, type AppMark } from "./appIcons";

const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };

/** An app's own icon (no choice, or "App icon" picked) without one read yet: a plain window. */
const APP_WINDOW_PATHS = ["M3 5h18v14H3z", "M3 9h18"];

export interface PickerApp {
  id: string;
  name: string;
  icon?: string | null;
  /** The app's own icon (a PNG data URL) when it could be read. */
  realIcon?: string | null;
}

/** Draws one app mark: a picked mark, the app's own icon, or its initials. */
export function AppMarkGlyph({ mark, name }: { mark: AppMark; name: string }) {
  if (mark.kind === "icon") return <svg {...iconProps} aria-hidden="true">{mark.icon.paths.map((d) => <path key={d} d={d} />)}</svg>;
  if (mark.kind === "image") return <img className="app-mark-image" src={mark.src} alt="" draggable={false} />;
  return <>{railInitialsOf(name)}</>;
}

/**
 * The icon picker for one app: its own icon, its initials or one of the marks. It floats near the
 * app (right-click its row in the selection or its header title) and closes on Escape or an outside press.
 */
export function AppIconPicker({ app, anchor, onPick, onClose }: {
  app: PickerApp;
  anchor: { top: number; left: number };
  /** A mark id, "initials", or null for the app's own icon. */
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
  const current = appIconById(app.icon)?.id ?? (app.icon === INITIALS_CHOICE ? INITIALS_CHOICE : null);
  return <div ref={ref} className="app-icon-picker" role="menu" aria-label={`Icon for ${app.name}`} style={{ top: anchor.top, left: anchor.left }}>
    <div className="app-icon-picker-title">{app.name}</div>
    <div className="app-icon-picker-grid">
      <button type="button" role="menuitemradio" aria-checked={current === null} aria-label="App icon" title="App icon" onClick={() => onPick(null)}>
        {app.realIcon
          ? <img className="app-mark-image" src={app.realIcon} alt="" draggable={false} />
          : <svg {...iconProps} aria-hidden="true">{APP_WINDOW_PATHS.map((d) => <path key={d} d={d} />)}</svg>}
      </button>
      <button type="button" role="menuitemradio" aria-checked={current === INITIALS_CHOICE} aria-label="Initials" title="Initials" onClick={() => onPick(INITIALS_CHOICE)}>
        <span className="app-panel-row-mark">{railInitialsOf(app.name)}</span>
      </button>
      {APP_ICONS.map((icon) => <button key={icon.id} type="button" role="menuitemradio" aria-checked={current === icon.id} aria-label={icon.label} title={icon.label} onClick={() => onPick(icon.id)}>
        <svg {...iconProps} aria-hidden="true">{icon.paths.map((d) => <path key={d} d={d} />)}</svg>
      </button>)}
    </div>
  </div>;
}
