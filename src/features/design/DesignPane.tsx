import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { READY_MADE_APPS, type AppInfo } from "../app-panel/apps";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignLayer, type DesignApp } from "./DesignLayer";
import { hostOf } from "./designTypes";
import type { useDesign } from "./useDesign";
import { useDesignHost } from "./useDesignHost";
import "./design.css";
import "./design-pane.css";

const NO_TARGET = "Ask the agent to open its app or page in design mode, or pick an app.";

/** Stops a program the agent had Yerminal start for the design area. */
function stopLaunched(id: string) {
  if (isTauri()) void invoke("design_launched_stop", { id }).catch(() => undefined);
}

/**
 * The design area: its own pane beside the app panel (opened from the right rail or by the agent's
 * `design-open`). The agent opens the target: a web page (`url`) is shown live in the stage and
 * marked over directly; an app (or a program the agent had Yerminal start) is placed over the stage
 * just long enough to take a frozen frame and scan its elements, then hidden. Picking an app from the
 * list stays as a fallback. Closing the area stops a program Yerminal started for it. Fullscreen
 * fills the window; Esc or the same button brings it back.
 */
export function DesignPane({ design }: { design: ReturnType<typeof useDesign> }) {
  const pane = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const { capture, release } = useDesignHost();
  const [apps, setApps] = useState<readonly AppInfo[]>(READY_MADE_APPS);
  const [fullscreen, setFullscreen] = useState(false);
  const [image, setImage] = useState<SnapshotImage | null>(null);
  const [note, setNote] = useState(NO_TARGET);
  const [refresh, setRefresh] = useState(0);
  const [interact, setInteract] = useState(false);
  const captureSeq = useRef(0);

  const url = design.target?.url ?? null;
  const targetId = url ? null : design.target?.appId ?? null;
  const launched = design.target?.launched && targetId ? targetId : null;
  const info = apps.find((app) => app.id === targetId) ?? null;
  const app: DesignApp | null = url
    ? { id: "web", name: hostOf(url), kind: "web", url }
    : targetId ? { id: targetId, name: design.target?.name ?? info?.name ?? targetId, kind: info?.kind ?? "custom" } : null;

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list").then((list) => { if (!cancelled && list) setApps(list); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // The agent opened (or reopened) design mode: bring the area forward.
  useEffect(() => { pane.current?.focus(); }, [design.focusTick]);

  // A program started for the design area lives while it is the target (and the area is open).
  useEffect(() => {
    if (!launched) return;
    return () => stopLaunched(launched);
  }, [launched]);

  // A new frame whenever the target, the size (fullscreen) or the user asks for one. A web page needs
  // none: it is live in the stage, and the hosted window is given back.
  useEffect(() => {
    const seq = ++captureSeq.current;
    setImage(null);
    if (url) { setNote(""); void release(); return; }
    if (!targetId) { setNote(NO_TARGET); return; }
    setNote("Taking a frame of the app...");
    void capture(targetId, stage.current, design.project).then(({ image: next, error }) => {
      if (seq !== captureSeq.current) return;
      setImage(next);
      if (error) setNote(error);
    });
  }, [targetId, url, fullscreen, refresh, capture, release, design.project]);

  useEffect(() => { setInteract(false); }, [url]);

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

  const close = () => {
    void release();
    if (launched) design.setTarget(null);
    design.close();
  };
  const pick = (id: string) => design.setTarget(id ? { appId: id } : null);

  const live = url ? (
    <iframe
      key={`${url}#${refresh}`}
      className="design-live"
      src={url}
      title={`Design target: ${hostOf(url)}`}
      sandbox="allow-scripts allow-same-origin allow-forms"
      referrerPolicy="no-referrer"
    />
  ) : undefined;

  return (
    <aside ref={pane} className="design-pane" data-fullscreen={fullscreen} aria-label="Design" tabIndex={-1}>
      <header className="design-pane-header">
        <h2>Design</h2>
        <select aria-label="Design target" value={targetId ?? ""} onChange={(event) => pick(event.target.value)}>
          <option value="">{url ? `Web page: ${hostOf(url)}` : "Pick an app"}</option>
          {launched && !info && <option value={launched}>{app?.name ?? launched}</option>}
          {apps.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {url && <button type="button" className="design-tool" aria-pressed={interact} onClick={() => setInteract((on) => !on)} title={interact ? "Back to marking" : "Use the page (marking pauses)"}>Interact</button>}
        <button type="button" className="design-tool" disabled={!targetId && !url} onClick={() => setRefresh((n) => n + 1)} title={url ? "Reload the page" : "Take a new frame of the app"}>Refresh</button>
        <button type="button" className="design-tool" aria-pressed={fullscreen} onClick={() => setFullscreen((on) => !on)} title={fullscreen ? "Back to the side (Esc)" : "Fill the window"}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
        <button type="button" className="design-tool" aria-label="Close design" onClick={close}>Close</button>
      </header>
      <DesignLayer image={image} app={app} design={{ ...design, close }} stage={stage} note={note} live={live} interact={interact} />
    </aside>
  );
}
