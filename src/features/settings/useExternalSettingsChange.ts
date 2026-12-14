import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { dequeueFile, enqueueFiles } from "./externalChangeQueue";

/** Files changed outside Yerminal awaiting approval; `current` is the one being asked. */
export function useExternalSettingsChange() {
  const [queue, setQueue] = useState<string[]>([]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ file: string }>("settings-external-change", (event) => {
      const file = event.payload?.file;
      if (file) setQueue((current) => enqueueFiles(current, [file]));
    }).then((off) => { if (disposed) off(); else unlisten = off; }).catch((error) => console.warn("settings-external-change listen failed", error));
    let unlistenCleared: (() => void) | undefined;
    void listen<{ file: string }>("settings-external-change-cleared", (event) => {
      const file = event.payload?.file;
      if (file) setQueue((current) => dequeueFile(current, file));
    }).then((off) => { if (disposed) off(); else unlistenCleared = off; }).catch((error) => console.warn("settings-external-change-cleared listen failed", error));
    invoke<string[]>("settings_guard_pending")
      .then((files) => { if (!disposed && Array.isArray(files)) setQueue((current) => enqueueFiles(current, files)); })
      .catch((error) => console.warn("settings_guard_pending failed", error));
    return () => { disposed = true; unlisten?.(); unlistenCleared?.(); };
  }, []);

  const resolve = useCallback((file: string, accept: boolean) => {
    setQueue((current) => dequeueFile(current, file));
    invoke("settings_guard_resolve", { file, accept }).catch((error) => console.warn("settings_guard_resolve failed", error));
  }, []);

  return { current: queue[0] ?? null, resolve };
}
