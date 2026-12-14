import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { READY_MADE_APPS, type AppInfo } from "../app-panel/apps";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignLayer, type DesignApp } from "./DesignLayer";
import type { useDesign } from "./useDesign";
import { useDesignHost } from "./useDesignHost";
import "./design.css";
import "./design-pane.css";

/**
 * The design area: its own pane beside the app panel (opened from the right rail or by the agent's
 * `design-open`). It hosts its own target: the app is placed over the stage just long enough to take
 * a frozen frame and scan its elements, then hidden; requests are marked on that frame. Fullscreen
 * fills the window; Esc or the same button brings it back.
 */
export function DesignPane({ design }: { design: ReturnType<typeof useDesign> }) {
  const pane = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const { capture, release } = useDesignHost();
  const [apps, setApps] = useState<readonly AppInfo[]>(READY_MADE_APPS);
  const [fullscreen, setFullscreen] = useState(false);
  const [image, setImage] = useState<SnapshotImage | null>(null);
  const [note, setNote] = useState("Pick an app to design.");
  const [refresh, setRefresh] = useState(0);
  const captureSeq = useRef(0);

  const targetId = design.target?.appId ?? null;
  const info = apps.find((app) => app.id === targetId) ?? null;
  const app: DesignApp | null = targetId ? { id: targetId, name: info?.name ?? targetId, kind: info?.kind ?? "custom" } : null;

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list").then((list) => { if (!cancelled && list) setApps(list); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // The agent opened (or reopened) design mode: bring the area forward.
  useEffect(() => { pane.current?.focus(); }, [design.focusTick]);

  // A new frame whenever the target, the size (fullscreen) or the user asks for one.
  useEffect(() => {
    const seq = ++captureSeq.current;
    setImage(null);
    if (!targetId) {
      setNote(design.target?.url ? "The agent asked for a web page. Pick the app that shows it from the list." : "Pick an app to design.");
      return;
    }
    setNote("Taking a frame of the app...");
    void capture(targetId, stage.current, design.project).then(({ image: next, error }) => {
      if (seq !== captureSeq.current) return;
      setImage(next);
      if (error) setNote(error);
    });
  }, [targetId, fullscreen, refresh, capture, design.project, design.target?.url]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const close = () => { void release(); design.close(); };
  const pick = (id: string) => design.setTarget(id ? { appId: id } : null);

  return (
    <aside ref={pane} className="design-pane" data-fullscreen={fullscreen} aria-label="Design" tabIndex={-1}>
      <header className="design-pane-header">
        <h2>Design</h2>
        <select aria-label="Design target" value={targetId ?? ""} onChange={(event) => pick(event.target.value)}>
          <option value="">Pick an app</option>
          {apps.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        <button type="button" className="design-tool" disabled={!targetId} onClick={() => setRefresh((n) => n + 1)} title="Take a new frame of the app">Refresh</button>
        <button type="button" className="design-tool" aria-pressed={fullscreen} onClick={() => setFullscreen((on) => !on)} title={fullscreen ? "Back to the side (Esc)" : "Fill the window"}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
        <button type="button" className="design-tool" aria-label="Close design" onClick={close}>Close</button>
      </header>
      <DesignLayer image={image} app={app} design={{ ...design, close }} stage={stage} note={note} />
    </aside>
  );
}
