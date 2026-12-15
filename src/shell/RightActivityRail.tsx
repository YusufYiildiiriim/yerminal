// Right activity rail, drawn like the left one (48 px card, 36 px icon buttons): the Apps button on top (then Design).
import { APPS_UNSUPPORTED_HINT } from "../features/app-panel/platform";

export function RightActivityRail({ unsupported = false, appsOpen, onToggleApps, designOpen = false, onToggleDesign }: {
  unsupported?: boolean;
  appsOpen: boolean;
  onToggleApps: () => void;
  /** The design area button; shown only when given. */
  designOpen?: boolean;
  onToggleDesign?: () => void;
}) {
  const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
  return <nav className="right-rail" aria-label="Right activity rail">
    <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} disabled={unsupported} title={unsupported ? APPS_UNSUPPORTED_HINT : appsOpen ? "Close apps" : "Show apps"} onClick={onToggleApps}>
      <svg {...iconProps} aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    </button>
    {onToggleDesign && <button className="right-rail-button" type="button" aria-label="Design" aria-pressed={designOpen} title={designOpen ? "Close design" : "Open design"} onClick={onToggleDesign}>
      <svg {...iconProps} aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" /><path d="M14 7l3 3" /></svg>
    </button>}
  </nav>;
}
