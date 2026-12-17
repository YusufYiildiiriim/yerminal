import { validAppIcons } from "./appIcons";
import { parsePlacement, type AppPlacement } from "./appPlacement";

/**
 * Apps per workspace (setting `appsPerWorkspace`, issue #137). While it is on, every workspace keeps
 * its own app list, marks and placement, and owns the hosted windows it opened. The backend still
 * hosts one window per app id for the whole window; the page only shows the active workspace's
 * share of them. Windows of other workspaces stay alive, hidden, and come back with their workspace.
 */
export const WORKSPACE_APPS_KEY = "yerminal.app-panel.workspaces";

/** Hosted apps and the shown one, as the backend reports them. */
export interface PanelState {
  apps: string[];
  active: string | null;
  /** Tabs whose window is free (moved and resized by the user inside the dock); the others are locked to it. */
  free?: string[];
}

export interface WorkspaceApps {
  /**
   * The user's own apps listed in this workspace's selection (ready-made apps are always listed).
   * null until the full list is known: then it becomes a copy of that list.
   */
  own: string[] | null;
  /** Mark chosen per app id (see `appIcons`). */
  icons: Record<string, string>;
  placement: AppPlacement;
  /** Hosted apps that belong to this workspace. */
  hosted: string[];
  /** The app shown last in this workspace; shown again when the workspace comes back. */
  active: string | null;
}

export type WorkspaceAppsMap = Record<string, WorkspaceApps>;

/** What a workspace without its own entry starts from: the global marks and placement. */
export interface GlobalApps {
  icons: Record<string, string>;
  placement: AppPlacement;
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

function parseEntry(raw: unknown): WorkspaceApps | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  return {
    own: isStringList(entry.own) ? entry.own : null,
    icons: validAppIcons(entry.icons),
    placement: parsePlacement(entry.placement),
    hosted: isStringList(entry.hosted) ? entry.hosted : [],
    active: typeof entry.active === "string" ? entry.active : null,
  };
}

export function readWorkspaceApps(storage: Pick<Storage, "getItem"> = localStorage): WorkspaceAppsMap {
  try {
    const raw: unknown = JSON.parse(storage.getItem(WORKSPACE_APPS_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    const map: WorkspaceAppsMap = {};
    for (const [id, value] of Object.entries(raw)) {
      const entry = parseEntry(value);
      if (entry) map[id] = entry;
    }
    return map;
  } catch {
    return {};
  }
}

export function writeWorkspaceApps(map: WorkspaceAppsMap, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(WORKSPACE_APPS_KEY, JSON.stringify(map));
  } catch {
    // A preference only; the lists start again from the global one after a restart.
  }
}

export function clearWorkspaceApps(storage: Pick<Storage, "removeItem"> = localStorage): void {
  try {
    storage.removeItem(WORKSPACE_APPS_KEY);
  } catch {
    // Nothing stored.
  }
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * One entry per workspace: a workspace without one starts from a copy of the global marks and
 * placement (its own-app list is copied once the list is known), and entries of workspaces that are
 * gone are dropped (their hosted apps go to the active workspace, see `trackHosted`).
 * Returns `map` itself when nothing changed.
 */
export function seedWorkspaces(map: WorkspaceAppsMap, workspaceIds: readonly string[], global: GlobalApps): WorkspaceAppsMap {
  // No workspace list yet (still loading): nothing is dropped.
  if (workspaceIds.length === 0) return map;
  const ids = new Set(workspaceIds);
  let changed = Object.keys(map).some((id) => !ids.has(id));
  const next: WorkspaceAppsMap = {};
  for (const id of workspaceIds) {
    const entry = map[id];
    if (entry) next[id] = entry;
    else {
      changed = true;
      next[id] = { own: null, icons: { ...global.icons }, placement: global.placement, hosted: [], active: null };
    }
  }
  return changed ? next : map;
}

/** A copy of `map` with one workspace's entry changed (`map` itself when the entry is missing). */
function updateEntry(map: WorkspaceAppsMap, workspaceId: string, change: (entry: WorkspaceApps) => WorkspaceApps): WorkspaceAppsMap {
  const entry = map[workspaceId];
  if (!entry) return map;
  const next = change(entry);
  return next === entry ? map : { ...map, [workspaceId]: next };
}

/**
 * Keeps the ownership in line with the hosted windows: ids whose window is gone are dropped
 * everywhere, and a hosted window no workspace owns (opened while the setting was off, or left by a
 * deleted workspace) goes to the active workspace. `pending` ids (a launch still waiting for its
 * window) are kept. Returns `map` itself when nothing changed.
 */
export function trackHosted(map: WorkspaceAppsMap, workspaceId: string, live: readonly string[], pending: readonly string[] = []): WorkspaceAppsMap {
  if (!map[workspaceId]) return map;
  let next = map;
  const owned = new Set<string>();
  for (const [id, entry] of Object.entries(map)) {
    const hosted = entry.hosted.filter((app) => live.includes(app) || pending.includes(app));
    for (const app of hosted) owned.add(app);
    if (!sameList(hosted, entry.hosted)) next = { ...next, [id]: { ...entry, hosted } };
  }
  const unowned = live.filter((app) => !owned.has(app));
  if (unowned.length > 0) next = updateEntry(next, workspaceId, (entry) => ({ ...entry, hosted: [...entry.hosted, ...unowned] }));
  return next;
}

/** Gives hosted apps to one workspace (a launch there takes a window another workspace had). */
export function claimHosted(map: WorkspaceAppsMap, workspaceId: string, ids: readonly string[]): WorkspaceAppsMap {
  if (!map[workspaceId] || ids.length === 0) return map;
  let next = map;
  for (const [id, entry] of Object.entries(map)) {
    if (id === workspaceId) continue;
    const hosted = entry.hosted.filter((app) => !ids.includes(app));
    if (hosted.length !== entry.hosted.length) next = { ...next, [id]: { ...entry, hosted } };
  }
  return updateEntry(next, workspaceId, (entry) => {
    const added = ids.filter((app) => !entry.hosted.includes(app));
    return added.length === 0 ? entry : { ...entry, hosted: [...entry.hosted, ...added] };
  });
}

export function rememberActive(map: WorkspaceAppsMap, workspaceId: string, active: string | null): WorkspaceAppsMap {
  return updateEntry(map, workspaceId, (entry) => (entry.active === active ? entry : { ...entry, active }));
}

export function setWorkspaceIcons(map: WorkspaceAppsMap, workspaceId: string, icons: Record<string, string>): WorkspaceAppsMap {
  return updateEntry(map, workspaceId, (entry) => ({ ...entry, icons }));
}

export function setWorkspacePlacement(map: WorkspaceAppsMap, workspaceId: string, placement: AppPlacement): WorkspaceAppsMap {
  return updateEntry(map, workspaceId, (entry) => ({ ...entry, placement }));
}

/** The first time a workspace sees the full list, its own-app list becomes a copy of it. */
export function copyOwnApps(map: WorkspaceAppsMap, workspaceId: string, ownIds: readonly string[]): WorkspaceAppsMap {
  return updateEntry(map, workspaceId, (entry) => (entry.own !== null ? entry : { ...entry, own: [...ownIds] }));
}

/**
 * Apps saved in one workspace are listed there only. Workspaces that have not copied the list yet
 * copy it as it was before the save (`previous`), so the new app does not reach them.
 */
export function addOwnApps(map: WorkspaceAppsMap, workspaceId: string, added: readonly string[], previous: readonly string[]): WorkspaceAppsMap {
  let next = map;
  for (const [id, entry] of Object.entries(map)) {
    if (entry.own === null) next = { ...next, [id]: { ...entry, own: [...previous] } };
  }
  return updateEntry(next, workspaceId, (entry) => {
    const own = entry.own ?? [...previous];
    return { ...entry, own: [...own, ...added.filter((app) => !own.includes(app))] };
  });
}

/**
 * Saved apps that no workspace lists go to `workspaceId`. Such an app was saved from outside the page
 * (the MCP bridge) while the page was not there to list it: before a reload, during a restart, or by
 * a build without the live hand-over. Without this it stays hidden in every workspace for good.
 * A workspace that has not copied the list yet lists every app, so then nothing is unlisted.
 * Returns `map` itself when nothing changed.
 */
export function adoptUnlistedApps(map: WorkspaceAppsMap, workspaceId: string, ownIds: readonly string[]): WorkspaceAppsMap {
  const entries = Object.values(map);
  if (!map[workspaceId] || entries.some((entry) => entry.own === null)) return map;
  const unlisted = ownIds.filter((app) => entries.every((entry) => !entry.own?.includes(app)));
  if (unlisted.length === 0) return map;
  return updateEntry(map, workspaceId, (entry) => ({ ...entry, own: [...(entry.own ?? []), ...unlisted] }));
}

/**
 * Removes an own app from one workspace's list. `unused` is true when no other workspace lists it
 * (a workspace that has not copied the list yet counts as listing it): then the saved app itself can go.
 */
export function removeOwnApp(map: WorkspaceAppsMap, workspaceId: string, appId: string, current: readonly string[]): { map: WorkspaceAppsMap; unused: boolean } {
  const unused = Object.entries(map).every(([id, entry]) => id === workspaceId || (entry.own !== null && !entry.own.includes(appId)));
  const next = updateEntry(map, workspaceId, (entry) => ({ ...entry, own: (entry.own ?? [...current]).filter((app) => app !== appId) }));
  return { map: next, unused };
}

/**
 * The share of the hosted apps one workspace shows. `parked` is true while the backend shows a
 * window this workspace does not own (or none of its own): that window is hidden, never closed,
 * and the workspace's own app is brought forward.
 */
export function scopePanel(full: PanelState, entry: Pick<WorkspaceApps, "hosted" | "active">): { state: PanelState; parked: boolean } {
  const apps = full.apps.filter((app) => entry.hosted.includes(app));
  const active = full.active !== null && apps.includes(full.active)
    ? full.active
    : entry.active !== null && apps.includes(entry.active) ? entry.active : apps[apps.length - 1] ?? null;
  const free = (full.free ?? []).filter((app) => apps.includes(app));
  return { state: { apps, active, free }, parked: active !== full.active };
}
