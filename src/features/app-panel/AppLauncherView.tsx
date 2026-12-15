import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { AppInfo } from "./apps";
import { AppMarkGlyph } from "./AppIconPicker";
import { resolveAppMark } from "./appIcons";
import { isWindowsPlatform } from "./platform";

const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

export function AppLauncherView({
  query,
  onQueryChange,
  openApps,
  activeId,
  shownReady,
  shownOwn,
  appIcons,
  realIcons,
  picking,
  onLaunch,
  onTabPointerDown,
  onOpenIconPicker,
  onStartEdit,
  onStartRemove,
  onOpenAi,
  onAddApp,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  openApps: { id: string; name: string }[];
  activeId: string | null;
  shownReady: AppInfo[];
  shownOwn: AppInfo[];
  appIcons: Record<string, string>;
  realIcons: Record<string, string>;
  picking: boolean;
  onLaunch: (id: string, name: string) => void;
  onTabPointerDown: (id: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenIconPicker: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onStartEdit: (app: AppInfo, trigger: HTMLElement) => void;
  onStartRemove: (app: AppInfo) => void;
  onOpenAi: () => void;
  onAddApp: () => void;
}) {
  const RowMark = ({ id, name }: { id: string; name: string }) => (
    <AppMarkGlyph mark={resolveAppMark(appIcons[id], realIcons[id])} name={name} />
  );

  return (
    <div className="app-panel-empty" role="group" aria-label="Apps">
      <div className="app-panel-search">
        <svg {...iconProps}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
        <input
          className="app-panel-search-input"
          type="search"
          aria-label="Search apps"
          placeholder="Search apps"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      <div className="app-panel-groups">
        {openApps.length > 0 && (
          <section className="app-panel-group" aria-label="Open apps">
            <div className="app-panel-group-head"><span>Open apps</span><span className="app-panel-group-count">{openApps.length}</span></div>
            <div className="app-panel-empty-list">
              {openApps.map((app) => (
                <button
                  key={app.id}
                  className="app-panel-empty-item app-panel-empty-open"
                  data-sub={app.id === activeId ? "shown" : undefined}
                  type="button"
                  aria-label={`Show ${app.name}`}
                  onPointerDown={(event) => onTabPointerDown(app.id, event)}
                  onContextMenu={onOpenIconPicker}
                  data-app-id={app.id}
                  onClick={() => onLaunch(app.id, app.name)}
                >
                  <span className="app-panel-row-mark" aria-hidden="true"><RowMark id={app.id} name={app.name} /></span>
                  <span className="app-panel-empty-name" title={app.name}>{app.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        {([["Ready-made", shownReady], ["Your apps", shownOwn]] as const).map(([label, group]) => group.length > 0 && (
          <section className="app-panel-group" key={label} aria-label={label}>
            <div className="app-panel-group-head"><span>{label}</span><span className="app-panel-group-count">{group.length}</span></div>
            <div className="app-panel-empty-list">
              {group.map((app) => (
                <div key={app.id} className="app-panel-empty-row" role="presentation">
                  <button
                    className="app-panel-empty-item"
                    data-sub={app.kind === "builtin" ? "web" : "stopped"}
                    type="button"
                    aria-label={`Open ${app.name}`}
                    onPointerDown={(event) => onTabPointerDown(app.id, event)}
                    onContextMenu={onOpenIconPicker}
                    data-app-id={app.id}
                    onClick={() => onLaunch(app.id, app.name)}
                  >
                    <span className="app-panel-row-mark" aria-hidden="true"><RowMark id={app.id} name={app.name} /></span>
                    <span className="app-panel-empty-name" title={app.name}>{app.name}</span>
                    {app.kind === "web" && <span className="app-panel-web-badge">web</span>}
                  </button>
                  {label === "Your apps" && <>
                    <button className="app-panel-menu-action" type="button" aria-label={`Edit ${app.name}`} title="Edit" onClick={(event) => onStartEdit(app, event.currentTarget)}>
                      <svg {...iconProps}><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                    </button>
                    <button className="app-panel-menu-action" type="button" aria-label={`Remove ${app.name}`} title="Remove" onClick={() => onStartRemove(app)}>
                      <svg {...iconProps}><path d="M7 7l10 10M17 7L7 17" /></svg>
                    </button>
                  </>}
                </div>
              ))}
            </div>
          </section>
        ))}
        {shownReady.length + shownOwn.length === 0 && <p className="app-panel-no-match">No app matches</p>}
      </div>
      <div className="app-panel-empty-footer">
        <button className="app-panel-empty-ai" type="button" disabled={!isWindowsPlatform()} title={isWindowsPlatform() ? undefined : "Windows only for now"} onClick={onOpenAi}>
          <svg {...iconProps}><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /></svg>
          <span>Add with AI</span>
        </button>
        <button className="app-panel-empty-add" type="button" disabled={picking} onClick={onAddApp}>Add app…</button>
      </div>
    </div>
  );
}
