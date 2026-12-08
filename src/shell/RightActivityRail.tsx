export interface RailApp { id: string; name: string }

// Right activity rail, drawn like the left one (48 px card, 36 px icon buttons): the Apps button on top, the open apps
// under it as small squares, and the auto-hide toggle at the bottom. Clicking an app brings it up in the app panel.
const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };

export function RightActivityRail({ appsOpen, onToggleApps, autoHide, onToggleAutoHide, apps = [], activeApp = null, onSelectApp }: {
  appsOpen: boolean;
  onToggleApps: () => void;
  autoHide: boolean;
  onToggleAutoHide: () => void;
  apps?: readonly RailApp[];
  activeApp?: string | null;
  onSelectApp?: (id: string) => void;
}) {
  return <nav className="right-rail" aria-label="Right activity rail">
    <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} title={appsOpen ? "Hide apps" : "Show apps"} onClick={onToggleApps}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    </button>
    {apps.length > 0 && <div className="right-rail-apps" role="list" aria-label="Open apps">
      {apps.map((app) => <button key={app.id} role="listitem" className="right-rail-button right-rail-app" type="button" title={app.name} aria-current={app.id === activeApp ? "true" : undefined} onClick={() => onSelectApp?.(app.id)}>
        <span className="right-rail-app-name">{app.name}</span>
      </button>)}
    </div>}
    {/* The left rail's panel icon, mirrored: the divider sits on the right, next to the app panel. */}
    <button className="right-rail-button right-rail-autohide" type="button" aria-label={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} aria-pressed={autoHide} title={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} onClick={onToggleAutoHide}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
    </button>
  </nav>;
}
