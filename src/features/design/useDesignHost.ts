import { useCallback, useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { isDockRectUsable, toDeviceRect, toDockRect, type DockRect } from "../app-panel/dockRect";
import { lendHost, placeRequest, setHostVisible, takeSnapshot } from "../app-panel/hostCommands";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import type { PanelState } from "../app-panel/workspaceApps";

export interface Capture { image: SnapshotImage | null; error: string | null }

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

/** Where the hosted window goes: an element's box, or a callback giving the box in CSS pixels
 * (the design target, measured without the view's zoom). */
export type RectSource = HTMLElement | null | (() => DockRect | null);

function deviceRectOf(source: RectSource): DockRect | null {
  const css = typeof source === "function" ? source() : source ? toDockRect(source.getBoundingClientRect()) : null;
  if (!css) return null;
  const rect = toDeviceRect(css, window.devicePixelRatio || 1);
  return isDockRectUsable(rect) ? rect : null;
}

/**
 * The design area's hold on the hosted window. The backend hosts one shown window, so the design
 * area borrows it (the app panel steps back while lent): the target is placed over the design frame,
 * one still frame is taken, the window's elements are scanned while it is still shown (so element
 * fractions match the frame), then the window is hidden again. Release gives the host back: a window
 * the design area opened is closed, and the app that was active before is active again.
 */
export function useDesignHost() {
  const lease = useRef<{ prev: string | null; opened: Set<string> } | null>(null);
  const last = useRef<DockRect | null>(null);
  /** Bumped by release: a capture still running then stops and leaves the host alone. */
  const generation = useRef(0);

  const capture = useCallback(async (target: string, frame: RectSource, project: string | null): Promise<Capture> => {
    if (!isTauri()) return { image: null, error: null };
    const mine = generation.current;
    const stale = () => generation.current !== mine;
    lendHost(true);
    await frames();
    await wait(50);
    const rect = deviceRectOf(frame);
    if (stale()) return { image: null, error: null };
    if (!rect) return { image: null, error: "The design area has no room for the frame." };
    last.current = rect;
    try {
      const state = await invoke<PanelState>("app_panel_state");
      if (stale()) return { image: null, error: null };
      if (!lease.current) lease.current = { prev: state.active, opened: new Set() };
      const held = lease.current;
      if (state.apps.includes(target)) await invoke("app_panel_activate", { id: target, rect });
      else { await invoke("app_panel_open", { id: target, rect }); held.opened.add(target); }
      // Released while opening: the window this capture opened goes away again.
      if (stale()) { if (held.opened.has(target)) await invoke("app_panel_close", { id: target, rect }).catch(() => undefined); return { image: null, error: null }; }
      // Only the current target stays open for the design area (a target picked before closes).
      for (const id of [...held.opened]) if (id !== target) { held.opened.delete(id); await invoke("app_panel_close", { id, rect }).catch(() => undefined); }
      await setHostVisible(true);
      await placeRequest(rect);
      await wait(350);
      if (stale()) return { image: null, error: null };
      const image = (await takeSnapshot()) ?? (await wait(300), await takeSnapshot());
      await invoke("design_scan", { project }).catch(() => undefined);
      return { image, error: image ? null : "Could not take a frame of the app. Try Refresh." };
    } catch (error) {
      return { image: null, error: String(error) };
    } finally {
      if (!stale()) await setHostVisible(false).catch(() => undefined);
    }
  }, []);

  const interactStart = useCallback(async (targetId: string, frameEl: RectSource): Promise<void> => {
    if (!targetId || !isTauri()) return;
    const mine = generation.current;
    const rect = deviceRectOf(frameEl) ?? last.current;
    if (!rect) return;
    last.current = rect;
    lendHost(true);
    await placeRequest(rect);
    if (generation.current !== mine) return;
    await setHostVisible(true);
  }, []);

  const interactEnd = useCallback(async (targetId: string, frameEl: RectSource, project: string | null = null): Promise<Capture> => {
    if (!targetId || !isTauri()) return { image: null, error: null };
    const mine = generation.current;
    const stale = () => generation.current !== mine;
    const rect = deviceRectOf(frameEl);
    if (rect) last.current = rect;
    try {
      const image = await takeSnapshot();
      await invoke("design_scan", { project }).catch(() => undefined);
      return { image, error: image ? null : "Could not take a frame of the app. Try Refresh." };
    } catch (error) {
      return { image: null, error: String(error) };
    } finally {
      if (!stale()) await setHostVisible(false).catch(() => undefined);
    }
  }, []);

  const release = useCallback(async () => {
    generation.current += 1;
    const held = lease.current;
    lease.current = null;
    if (!held || !isTauri()) { lendHost(false); return; }
    const rect = last.current ?? { x: 0, y: 0, width: 1, height: 1 };
    try {
      await setHostVisible(false);
      for (const id of held.opened) await invoke("app_panel_close", { id, rect }).catch(() => undefined);
      const state = await invoke<PanelState>("app_panel_state");
      if (held.prev && state.apps.includes(held.prev) && state.active !== held.prev) await invoke("app_panel_activate", { id: held.prev, rect });
    } catch { /* the app panel reads the state again when it takes the host back */ }
    lendHost(false);
  }, []);

  // Leaving the page (or unmounting the area) gives the host back.
  useEffect(() => () => { void release(); }, [release]);

  return { capture, interactStart, interactEnd, release };
}
