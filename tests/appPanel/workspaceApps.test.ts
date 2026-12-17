import { describe, expect, it } from "vitest";
import {
  WORKSPACE_APPS_KEY,
  addOwnApps,
  adoptUnlistedApps,
  claimHosted,
  copyOwnApps,
  readWorkspaceApps,
  removeOwnApp,
  scopePanel,
  seedWorkspaces,
  trackHosted,
  writeWorkspaceApps,
  type WorkspaceApps,
  type WorkspaceAppsMap,
} from "../../src/features/app-panel/workspaceApps";

const PANEL = { mode: "panel" } as const;
const entry = (over: Partial<WorkspaceApps> = {}): WorkspaceApps => ({ own: null, icons: {}, placement: PANEL, hosted: [], active: null, ...over });

describe("workspaceApps", () => {
  it("seeds every workspace from a copy of the global marks and placement", () => {
    const global = { icons: { x: "chat" }, placement: { mode: "full" } as const };
    const map = seedWorkspaces({}, ["a", "b"], global);
    expect(map.a).toEqual({ own: null, icons: { x: "chat" }, placement: { mode: "full" }, hosted: [], active: null });
    expect(map.b.icons).not.toBe(global.icons);
  });

  it("keeps existing entries, adds a new workspace from the global copy and drops a deleted one", () => {
    const start: WorkspaceAppsMap = { a: entry({ icons: { x: "mail" }, hosted: ["x"] }), gone: entry({ hosted: ["youtube"] }) };
    const map = seedWorkspaces(start, ["a", "c"], { icons: { x: "chat" }, placement: PANEL });
    expect(map.a).toBe(start.a);
    expect(map.c.icons).toEqual({ x: "chat" });
    expect(map.gone).toBeUndefined();
    expect(seedWorkspaces(map, ["a", "c"], { icons: {}, placement: PANEL })).toBe(map);
    expect(seedWorkspaces(map, [], { icons: {}, placement: PANEL })).toBe(map);
  });

  it("gives unowned hosted apps to the active workspace and drops closed ones everywhere", () => {
    const start: WorkspaceAppsMap = { a: entry({ hosted: ["x", "youtube"] }), b: entry({ hosted: ["custom-1"] }) };
    const map = trackHosted(start, "b", ["x", "custom-1", "orphan"]);
    expect(map.a.hosted).toEqual(["x"]);
    expect(map.b.hosted).toEqual(["custom-1", "orphan"]);
    expect(trackHosted(map, "b", ["x", "custom-1", "orphan"])).toBe(map);
  });

  it("keeps a pending launch while its window is not hosted yet", () => {
    const map = trackHosted({ a: entry({ hosted: ["x"] }) }, "a", [], ["x"]);
    expect(map.a.hosted).toEqual(["x"]);
  });

  it("moves a claimed app to the workspace that launched it", () => {
    const map = claimHosted({ a: entry({ hosted: ["x"] }), b: entry() }, "b", ["x"]);
    expect(map.a.hosted).toEqual([]);
    expect(map.b.hosted).toEqual(["x"]);
  });

  it("shows only the workspace's own hosted apps and parks a window it does not own", () => {
    const full = { apps: ["x", "youtube"], active: "youtube", free: ["x", "youtube"] };
    expect(scopePanel(full, { hosted: ["youtube"], active: null })).toEqual({ state: { apps: ["youtube"], active: "youtube", free: ["youtube"] }, parked: false });
    expect(scopePanel(full, { hosted: ["x"], active: "x" })).toEqual({ state: { apps: ["x"], active: "x", free: ["x"] }, parked: true });
    expect(scopePanel(full, { hosted: [], active: null })).toEqual({ state: { apps: [], active: null, free: [] }, parked: true });
  });

  it("copies the own-app list once and lists a new app only in the workspace that saved it", () => {
    let map: WorkspaceAppsMap = { a: entry(), b: entry() };
    map = copyOwnApps(map, "a", ["custom-1"]);
    expect(copyOwnApps(map, "a", ["other"]).a.own).toEqual(["custom-1"]);
    map = addOwnApps(map, "a", ["custom-2"], ["custom-1"]);
    expect(map.a.own).toEqual(["custom-1", "custom-2"]);
    expect(map.b.own).toEqual(["custom-1"]);
  });

  it("gives saved apps that no workspace lists to the active workspace", () => {
    const map: WorkspaceAppsMap = { a: entry({ own: ["custom-1"] }), b: entry({ own: ["custom-2"] }) };
    const next = adoptUnlistedApps(map, "b", ["custom-1", "custom-2", "custom-3"]);
    expect(next.a.own).toEqual(["custom-1"]);
    expect(next.b.own).toEqual(["custom-2", "custom-3"]);
    // Every app listed somewhere: nothing changes.
    expect(adoptUnlistedApps(map, "a", ["custom-1", "custom-2"])).toBe(map);
    // A workspace that has not copied the list yet lists every app.
    const fresh = { ...map, c: entry() };
    expect(adoptUnlistedApps(fresh, "a", ["custom-3"])).toBe(fresh);
    // Unknown workspace: nothing changes.
    expect(adoptUnlistedApps(map, "zz", ["custom-3"])).toBe(map);
  });

  it("removes an own app from one workspace and reports when no workspace lists it any more", () => {
    const map: WorkspaceAppsMap = { a: entry({ own: ["custom-1", "custom-2"] }), b: entry({ own: ["custom-1"] }) };
    const shared = removeOwnApp(map, "a", "custom-1", []);
    expect(shared.unused).toBe(false);
    expect(shared.map.a.own).toEqual(["custom-2"]);
    expect(removeOwnApp(map, "a", "custom-2", []).unused).toBe(true);
    // A workspace that has not copied the list yet still counts as listing it.
    expect(removeOwnApp({ ...map, c: entry() }, "a", "custom-2", []).unused).toBe(false);
  });

  it("reads back what it writes and ignores broken data", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    writeWorkspaceApps({ a: entry({ own: ["custom-1"], hosted: ["x"], active: "x", icons: { x: "chat" } }) }, storage);
    expect(readWorkspaceApps(storage).a).toEqual(entry({ own: ["custom-1"], hosted: ["x"], active: "x", icons: { x: "chat" } }));
    store.set(WORKSPACE_APPS_KEY, "{broken");
    expect(readWorkspaceApps(storage)).toEqual({});
    store.set(WORKSPACE_APPS_KEY, JSON.stringify({ a: 3, b: { hosted: [1] } }));
    expect(readWorkspaceApps(storage)).toEqual({ b: entry() });
  });
});
