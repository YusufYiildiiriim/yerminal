// Right activity rail, drawn like the left one (48 px card, 36 px icon buttons):
// top: Apps button, then open apps (icon buttons with right-click context menu), bottom: Design button.
import type { PointerEvent as ReactPointerEvent } from "react";
import { AppMarkGlyph } from "../features/app-panel/AppIconPicker";
import { resolveAppMark } from "../features/app-panel/appIcons";
import { APPS_UNSUPPORTED_HINT } from "../features/app-panel/platform";

export interface RailApp {
  id: string;
  name: string;
  realIcon?: string | null;
}

const NO_APPS: readonly RailApp[] = [];
const NO_ICONS: Record<string, string> = {};

export function RightActivityRail({
  unsupported = false,
  appsOpen,
  onToggleApps,
  apps = NO_APPS,
  activeAppId = null,
  appIcons = NO_ICONS,
  onSelectApp,
  onAppContextMenu,
  onAppPointerDown,
  designOpen = false,
  onToggleDesign,
}: {
  unsupported?: boolean;
  appsOpen: boolean;
  onToggleApps: () => void;
  apps?: readonly RailApp[];
  activeAppId?: string | null;
  appIcons?: Record<string, string>;
  onSelectApp?: (id: string) => void;
  onAppContextMenu?: (id: string, anchor: { top: number; left: number }) => void;
  onAppPointerDown?: (id: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  /** The design area button; shown only when given. */
  designOpen?: boolean;
  onToggleDesign?: () => void;
}) {
  const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
  return (
    <nav className="right-rail" aria-label="Right activity rail">
      <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} disabled={unsupported} title={unsupported ? APPS_UNSUPPORTED_HINT : appsOpen ? "Close apps" : "Show apps"} onClick={onToggleApps}>
        <svg {...iconProps} aria-hidden="true"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
      </button>
      {apps.length > 0 && (
        <div className="right-rail-apps" role="list" aria-label="Open apps">
          {apps.map((app) => (
            <div key={app.id} role="listitem">
              <button
                className="right-rail-button right-rail-app"
                type="button"
                aria-label={app.name}
                aria-pressed={activeAppId === app.id}
                title={app.name}
                data-app-id={app.id}
                onClick={() => onSelectApp?.(app.id)}
                onPointerDown={(event) => onAppPointerDown?.(app.id, event)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  onAppContextMenu?.(app.id, {
                    top: event.clientY || rect.top,
                    left: event.clientX || rect.left,
                  });
                }}
              >
                <AppMarkGlyph mark={resolveAppMark(appIcons[app.id], app.realIcon)} name={app.name} />
              </button>
            </div>
          ))}
        </div>
      )}
      {onToggleDesign && (
        <button className="right-rail-button right-rail-design" type="button" aria-label="Design" aria-pressed={designOpen} title={designOpen ? "Close design" : "Open design"} onClick={onToggleDesign}>
          <svg {...iconProps} aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" /><path d="M14 7l3 3" /></svg>
        </button>
      )}
    </nav>
  );
}
