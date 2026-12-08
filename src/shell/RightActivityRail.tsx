export interface RailApp { id: string; name: string }

// Right activity rail: every open app is a small square with its name (no icons); clicking one brings it up in the app panel.
// "Apps" opens or hides the panel, "Auto" turns auto-hide on or off.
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
    <button className="right-rail-button right-rail-text" type="button" aria-label="Apps" aria-pressed={appsOpen} title={appsOpen ? "Hide apps" : "Show apps"} onClick={onToggleApps}>Apps</button>
    {apps.length > 0 && <div className="right-rail-apps" role="list" aria-label="Open apps">
      {apps.map((app) => <button key={app.id} role="listitem" className="right-rail-button right-rail-app" type="button" title={app.name} aria-current={app.id === activeApp ? "true" : undefined} onClick={() => onSelectApp?.(app.id)}>
        <span className="right-rail-app-name">{app.name}</span>
      </button>)}
    </div>}
    <button className="right-rail-button right-rail-autohide right-rail-text" type="button" aria-label={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} aria-pressed={autoHide} title={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} onClick={onToggleAutoHide}>Auto</button>
  </nav>;
}
