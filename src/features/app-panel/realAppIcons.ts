import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * The hosted apps' own icons (PNG data URLs read by the backend from the app's window, see
 * `app_panel_app_icon`). Each app is asked for once per session; an app without one stays out.
 */
const PNG_DATA_URL = "data:image/png;base64,";
/**
 * Wait after an app shows up before its icon is read: a browser app window sets the site's icon
 * once the page has loaded, and the answer is kept for the session.
 */
export const REAL_ICON_DELAY_MS = 1500;

const requested = new Set<string>();
const found = new Map<string, string>();

/** Test seam: forgets the icons read so far. */
export function resetRealAppIcons() {
  requested.clear();
  found.clear();
}

/** Only a PNG data URL is shown; anything else (an error, no icon) leaves the app on its fallback. */
export function acceptIcon(value: unknown): string | null {
  return typeof value === "string" && value.startsWith(PNG_DATA_URL) && value.length > PNG_DATA_URL.length ? value : null;
}

/** Reads the icon of one app once a session; later calls get the remembered answer. */
export async function loadRealAppIcon(id: string): Promise<string | null> {
  if (requested.has(id)) return found.get(id) ?? null;
  requested.add(id);
  let icon: string | null = null;
  try {
    icon = acceptIcon(await invoke<unknown>("app_panel_app_icon", { id }));
  } catch {
    icon = null;
  }
  if (icon) found.set(id, icon);
  return icon;
}

const knownIcons = (): Record<string, string> => Object.fromEntries(found);

/** Own icons of the given (open) apps, by id; each is read once a session, `delayMs` after it shows up. */
export function useRealAppIcons(ids: readonly string[], delayMs = REAL_ICON_DELAY_MS): Record<string, string> {
  const [icons, setIcons] = useState<Record<string, string>>(knownIcons);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const key = ids.join("\n");
  useEffect(() => {
    if (!isTauri()) return;
    const pending = key.split("\n").filter((id) => id !== "" && !requested.has(id));
    if (pending.length === 0) return;
    // A change of the open apps before the wait is over starts the wait again for the ones still not asked.
    const timer = setTimeout(() => {
      for (const id of pending) {
        // A read in flight finishes even when the open apps change meanwhile: its answer is kept.
        void loadRealAppIcon(id).then((icon) => {
          if (mounted.current && icon) setIcons((previous) => (previous[id] === icon ? previous : { ...previous, [id]: icon }));
        });
      }
    }, delayMs);
    return () => clearTimeout(timer);
  }, [key, delayMs]);
  return icons;
}
