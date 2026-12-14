import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { DockRect } from "./dockRect";
import { parseSnapshot, type SnapshotImage } from "./snapshotImage";

/**
 * Numbers placement and hide/show requests upward so the backend can drop one that arrives late
 * (the commands run on separate threads). Starts at the clock so a reloaded page still counts
 * higher than the numbers the backend saw before. Shared by every user of the hosted window.
 */
let requestSeq = Date.now();
export const placeRequest = (rect: DockRect) => invoke("app_panel_place", { rect, seq: ++requestSeq });
/** A show sent before the app selection opened must not land after its hide and bring the window back. */
export const setHostVisible = (visible: boolean) => invoke("app_panel_set_visible", { visible, seq: ++requestSeq });

/** One still frame of the shown hosted window (null when it could not be taken). */
export async function takeSnapshot(): Promise<SnapshotImage | null> {
  try {
    return parseSnapshot(await invoke<unknown>("app_panel_snapshot"));
  } catch {
    return null;
  }
}

/**
 * The hosted window is lent to the design area: the backend hosts one shown window, so while the
 * design area holds it the app panel neither places nor shows it (and shows a note instead).
 */
let lent = false;
const listeners = new Set<() => void>();

export function lendHost(next: boolean): void {
  if (lent === next) return;
  lent = next;
  listeners.forEach((listener) => listener());
}

export const isHostLent = () => lent;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useHostLent(): boolean {
  return useSyncExternalStore(subscribe, isHostLent, isHostLent);
}
