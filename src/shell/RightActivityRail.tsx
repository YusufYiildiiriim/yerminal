import { useCallback, useEffect, useRef, useState } from "react";
import { APP_ICONS, appIconById, railInitialsOf } from "../features/app-panel/appIcons";

export interface RailApp { id: string; name: string; icon?: string | null }

// Right activity rail, drawn like the left one (48 px card, 36 px icon buttons): the Apps button on top, the open apps
// under it as small squares, and the auto-hide toggle at the bottom. Clicking an app brings it up in the app panel;
// right-clicking it opens a picker for the app's icon, which shows above the app in the panel header. The squares
// themselves keep the initials, so the icon is not drawn twice (above and beside the app).
const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };

function IconGlyph({ paths }: { paths: readonly string[] }) {
  return <svg {...iconProps} aria-hidden="true">{paths.map((d) => <path key={d} d={d} />)}</svg>;
}

function AppIconPicker({ app, anchor, onPick, onClose }: {
  app: RailApp;
  anchor: { top: number; right: number };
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
  return <div ref={ref} className="right-rail-icon-picker" role="menu" aria-label={`Icon for ${app.name}`} style={{ top: anchor.top, right: anchor.right }}>
    <div className="right-rail-icon-picker-title">{app.name}</div>
    <div className="right-rail-icon-picker-grid">
      <button type="button" role="menuitemradio" aria-checked={current === null} aria-label="Initials" title="Initials" onClick={() => onPick(null)}>
        <span className="right-rail-app-initials">{railInitialsOf(app.name)}</span>
      </button>
      {APP_ICONS.map((icon) => <button key={icon.id} type="button" role="menuitemradio" aria-checked={current === icon.id} aria-label={icon.label} title={icon.label} onClick={() => onPick(icon.id)}>
        <IconGlyph paths={icon.paths} />
      </button>)}
    </div>
  </div>;
}

export function RightActivityRail({ appsOpen, onToggleApps, autoHide, onToggleAutoHide, apps = [], activeApp = null, onSelectApp, onSetAppIcon }: {
  appsOpen: boolean;
  onToggleApps: () => void;
  autoHide: boolean;
  onToggleAutoHide: () => void;
  apps?: readonly RailApp[];
  activeApp?: string | null;
  onSelectApp?: (id: string) => void;
  onSetAppIcon?: (id: string, iconId: string | null) => void;
}) {
  const [picker, setPicker] = useState<{ id: string; top: number; right: number } | null>(null);
  const closePicker = useCallback(() => setPicker(null), []);
  const pickerApp = picker ? apps.find((app) => app.id === picker.id) : undefined;
  return <nav className="right-rail" aria-label="Right activity rail">
    <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} title={appsOpen ? "Hide apps" : "Show apps"} onClick={onToggleApps}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    </button>
    {apps.length > 0 && <div className="right-rail-apps" role="list" aria-label="Open apps">
      {apps.map((app) => (
        <button key={app.id} role="listitem" className="right-rail-button right-rail-app" type="button" aria-label={app.name} title={onSetAppIcon ? `${app.name} (right-click to change its icon)` : app.name} aria-current={app.id === activeApp ? "true" : undefined}
          onClick={() => onSelectApp?.(app.id)}
          onContextMenu={onSetAppIcon ? (event) => {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setPicker({ id: app.id, top: rect.top, right: window.innerWidth - rect.left + 6 });
          } : undefined}>
          <span className="right-rail-app-initials">{railInitialsOf(app.name)}</span>
        </button>
      ))}
    </div>}
    {picker && pickerApp && onSetAppIcon && <AppIconPicker app={pickerApp} anchor={picker} onClose={closePicker} onPick={(iconId) => { onSetAppIcon(pickerApp.id, iconId); setPicker(null); }} />}
    {/* The left rail's panel icon, mirrored: the divider sits on the right, next to the app panel. */}
    <button className="right-rail-button right-rail-autohide" type="button" aria-label={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} aria-pressed={autoHide} title={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} onClick={onToggleAutoHide}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
    </button>
  </nav>;
}
