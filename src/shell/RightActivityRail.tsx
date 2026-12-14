// Right activity rail, drawn like the left one (48 px card, 36 px icon buttons): the Apps button on top (then Design) and
// the auto-hide toggle at the bottom. The Apps button opens the app selection in the dock (the open apps
// are listed there with their icons, at the top); the rail itself lists no apps, so it stays short.
import { APPS_UNSUPPORTED_HINT } from "../features/app-panel/platform";

export function RightActivityRail({ unsupported = false, appsOpen, onToggleApps, autoHide, onToggleAutoHide, designOpen = false, onToggleDesign }: {
  unsupported?: boolean;
  appsOpen: boolean;
  onToggleApps: () => void;
  autoHide: boolean;
  onToggleAutoHide: () => void;
  /** The design area button; shown only when given. */
  designOpen?: boolean;
  onToggleDesign?: () => void;
}) {
  const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
  return <nav className="right-rail" aria-label="Right activity rail">
    <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} disabled={unsupported} title={unsupported ? APPS_UNSUPPORTED_HINT : appsOpen ? "Back to the app" : "Show apps"} onClick={onToggleApps}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    </button>
    {onToggleDesign && <button className="right-rail-button" type="button" aria-label="Design" aria-pressed={designOpen} title={designOpen ? "Close design" : "Open design"} onClick={onToggleDesign}>
      <svg {...iconProps} aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" /><path d="M14 7l3 3" /></svg>
    </button>}
    {/* The left rail's panel icon, mirrored: the divider sits on the right, next to the app panel. */}
    <button className="right-rail-button right-rail-autohide" type="button" aria-label={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} aria-pressed={autoHide} disabled={unsupported} title={unsupported ? APPS_UNSUPPORTED_HINT : autoHide ? "Keep app panel visible" : "Automatically hide app panel"} onClick={onToggleAutoHide}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
    </button>
  </nav>;
}
