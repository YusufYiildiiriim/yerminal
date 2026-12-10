import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readAppIcons, withAppIcon, writeAppIcon, writeAppIcons } from "./appIcons";
import type { AppPlacement } from "./appPlacement";
import { readDockPlacement, writeDockPlacement } from "./dockPrefs";
import {
  clearWorkspaceApps,
  readWorkspaceApps,
  seedWorkspaces,
  setWorkspaceIcons,
  setWorkspacePlacement,
  writeWorkspaceApps,
  type WorkspaceApps,
  type WorkspaceAppsMap,
} from "./workspaceApps";

/** The active workspace's share of the app panel, handed to the dock while apps are kept per workspace. */
export interface AppScope {
  workspaceId: string;
  map: WorkspaceAppsMap;
  entry: WorkspaceApps;
  /** Changes the stored map (every workspace's entry); the change is written at once. */
  update: (change: (map: WorkspaceAppsMap) => WorkspaceAppsMap) => void;
}

/**
 * App marks and placement of the app panel: global (setting off, the old behaviour), or the active
 * workspace's own (setting on). Turning the setting on copies the global marks and placement to every
 * workspace (a workspace made later starts from the same copy); turning it off makes the active
 * workspace's marks and placement global again and drops the per-workspace lists.
 */
export function useWorkspaceApps({ enabled, workspaceId, workspaceIds }: { enabled: boolean; workspaceId: string | null; workspaceIds: readonly string[] }) {
  const [globalIcons, setGlobalIcons] = useState(() => readAppIcons());
  const [globalPlacement, setGlobalPlacement] = useState<AppPlacement>(() => readDockPlacement());
  const [stored, setStored] = useState<WorkspaceAppsMap>(() => (enabled ? readWorkspaceApps() : {}));
  const idsKey = workspaceIds.join("\n");
  // The ids are compared by value: a new array with the same workspaces keeps the map.
  const ids = useMemo(() => [...workspaceIds], [idsKey]);
  const global = useMemo(() => ({ icons: globalIcons, placement: globalPlacement }), [globalIcons, globalPlacement]);
  const map = useMemo(() => (enabled ? seedWorkspaces(stored, ids, global) : stored), [enabled, stored, ids, global]);

  // A workspace that is new (or gone) changes the map: it is written once. The seed is applied to the
  // latest stored map, so a change the dock made in the same commit (its effects run first) is kept.
  useEffect(() => {
    if (!enabled || map === stored) return;
    setStored((current) => {
      const next = seedWorkspaces(current, ids, global);
      if (next !== current) writeWorkspaceApps(next);
      return next;
    });
  }, [enabled, map, stored, ids, global]);

  // Turning the setting on starts from the global lists; turning it off hands the active workspace's back.
  const wasEnabled = useRef(enabled);
  const mapRef = useRef(map);
  mapRef.current = map;
  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  useEffect(() => {
    if (wasEnabled.current === enabled) return;
    wasEnabled.current = enabled;
    // Off, nothing is kept per workspace: the map is empty and the seed above copies the global lists.
    if (enabled) return;
    const entry = workspaceRef.current ? mapRef.current[workspaceRef.current] : undefined;
    if (entry) {
      setGlobalIcons(writeAppIcons(entry.icons));
      writeDockPlacement(entry.placement);
      setGlobalPlacement(entry.placement);
    }
    clearWorkspaceApps();
    setStored({});
  }, [enabled]);

  const update = useCallback((change: (current: WorkspaceAppsMap) => WorkspaceAppsMap) => {
    setStored((current) => {
      const next = change(seedWorkspaces(current, ids, global));
      if (next !== current) writeWorkspaceApps(next);
      return next;
    });
  }, [ids, global]);

  const entry = enabled && workspaceId ? map[workspaceId] : undefined;

  const setIcon = useCallback((id: string, iconId: string | null) => {
    if (enabled && workspaceId) {
      update((current) => {
        const own = current[workspaceId];
        return own ? setWorkspaceIcons(current, workspaceId, withAppIcon(own.icons, id, iconId)) : current;
      });
      return;
    }
    setGlobalIcons(writeAppIcon(id, iconId));
  }, [enabled, workspaceId, update]);

  const setPlacement = useCallback((placement: AppPlacement) => {
    if (enabled && workspaceId) {
      update((current) => setWorkspacePlacement(current, workspaceId, placement));
      return;
    }
    setGlobalPlacement(placement);
    writeDockPlacement(placement);
  }, [enabled, workspaceId, update]);

  const scope = useMemo<AppScope | null>(
    () => (entry && workspaceId ? { workspaceId, map, entry, update } : null),
    [entry, workspaceId, map, update],
  );

  return {
    icons: entry ? entry.icons : globalIcons,
    setIcon,
    placement: entry ? entry.placement : globalPlacement,
    setPlacement,
    scope,
  };
}
