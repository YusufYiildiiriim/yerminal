import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignMcpSetupPanel } from "../ai-setup/mcpSetup";
import { DesignSkillPanel } from "./DesignSkillPanel";
import { DesignLayer, type DesignApp } from "./DesignLayer";
import { hostOf } from "./designTypes";
import type { useDesign } from "./useDesign";
import { useDesignHost } from "./useDesignHost";
import { useDesignViewport } from "./useDesignViewport";
import type { DockRect } from "../app-panel/dockRect";
import "./design.css";
import "./design-pane.css";

const NO_TARGET = "Ask the agent to open its app or page in design mode.";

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
  const frameRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const requestsBtnRef = useRef<HTMLButtonElement>(null);
  const { capture, interactStart, interactEnd, release } = useDesignHost();
  const [fullscreen, setFullscreen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [draftCount, setDraftCount] = useState(0);
  const [image, setImage] = useState<SnapshotImage | null>(null);
  const [note, setNote] = useState(NO_TARGET);
  const [refresh, setRefresh] = useState(0);
  const [clearTick, setClearTick] = useState(0);
  const captureSeq = useRef(0);
  const desktopInteracting = useRef<{ active: boolean; targetId: string | null }>({ active: false, targetId: null });

  const url = design.target?.url ?? null;
  const targetId = url ? null : design.target?.appId ?? null;
  const launched = design.target?.launched && targetId ? targetId : null;
  // A resize of a desktop target takes a new frame at the new size; a web page resizes live.
  const viewport = useDesignViewport({ stage, box: boxRef, resetKey: url ?? targetId ?? null, onResizeEnd: () => { if (!url) setRefresh((n) => n + 1); } });
  const offsetRef = useRef(viewport.offset);
  offsetRef.current = viewport.offset;
  /** The target box where the hosted window goes, in CSS pixels, without the view zoom (the real window cannot be scaled). */
  const targetRect = (): DockRect | null => {
    const s = stage.current;
    if (!s) return null;
    const r = s.getBoundingClientRect();
    const b = boxRef.current;
    if (!b || !b.offsetWidth || !b.offsetHeight) return { x: r.left, y: r.top, width: r.width, height: r.height };
    return { x: r.left + s.clientLeft + b.offsetLeft + offsetRef.current.x, y: r.top + s.clientTop + b.offsetTop + offsetRef.current.y, width: b.offsetWidth, height: b.offsetHeight };
  };
  const targetLabel = url ? hostOf(url) : design.target?.name ?? targetId ?? null;
  const app: DesignApp | null = url
    ? { id: "web", name: hostOf(url), kind: "web", url }
    : targetId ? { id: targetId, name: design.target?.name ?? targetId, kind: "custom" } : null;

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
    desktopInteracting.current = { active: false, targetId: null };
    setImage(null);
    if (url) { setNote(""); void release(); return; }
    if (!targetId) { setNote(NO_TARGET); return; }
    setNote("Taking a frame of the app...");
    void capture(targetId, targetRect, design.project).then(({ image: next, error }) => {
      if (seq !== captureSeq.current) return;
      setImage(next);
      if (error) setNote(error);
    });
  }, [targetId, url, fullscreen, refresh, capture, release, design.project]);

  const handleInteractChange = (active: boolean) => {
    if (url || !targetId) return;
    if (active && !desktopInteracting.current.active) {
      desktopInteracting.current = { active: true, targetId };
      void interactStart(targetId, targetRect);
      return;
    }
    if (!active && desktopInteracting.current.active) {
      const id = desktopInteracting.current.targetId ?? targetId;
      desktopInteracting.current = { active: false, targetId: null };
      const seq = ++captureSeq.current;
      void interactEnd(id, targetRect, design.project).then(({ image: fresh, error }) => {
        if (seq !== captureSeq.current) return;
        if (fresh) setImage(fresh);
        if (error) setNote(error);
      });
    }
  };

  useEffect(() => {
    if (!requestsOpen && !fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (requestsOpen) setRequestsOpen(false);
      else if (fullscreen) setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestsOpen, fullscreen]);

  const close = () => {
    void release();
    if (launched) design.setTarget(null);
    design.close();
  };

  const clear = () => {
    design.setHighlight(null);
    design.setMessage(null);
    viewport.reset();
    setClearTick((n) => n + 1);
  };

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

  const requestCount = draftCount + design.rounds.length;

  return (
    <aside ref={pane} className="design-pane" data-fullscreen={fullscreen} aria-label="Design" tabIndex={-1}>
      <header className="design-pane-header">
        <h2>Design</h2>
        <span className="design-target-name" title={url ?? targetLabel ?? undefined}>{targetLabel ?? "No target"}</span>
        <button
          ref={requestsBtnRef}
          type="button"
          className="design-tool"
          aria-haspopup="dialog"
          aria-expanded={requestsOpen}
          onClick={() => setRequestsOpen((open) => !open)}
          title="Show current requests and round history"
        >
          {requestCount > 0 ? `Requests (${requestCount})` : "Requests"}
        </button>
        <DesignSkillPanel project={design.project} setupShown={!targetId && !url} />
        <button type="button" className="design-tool" aria-label="Clear design workspace" onClick={clear} title="Clear active marks and reset stage">Clear</button>
        <button type="button" className="design-tool" disabled={!targetId && !url} onClick={() => setRefresh((n) => n + 1)} title={url ? "Reload the page" : "Take a new frame of the app"}>Refresh</button>
        <button type="button" className="design-tool" aria-pressed={fullscreen} onClick={() => setFullscreen((on) => !on)} title={fullscreen ? "Back to the side (Esc)" : "Fill the window"}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
        <button type="button" className="design-tool" aria-label="Close design" onClick={close}>Close</button>
      </header>
      <DesignLayer
        image={image}
        app={app}
        design={{ ...design, close }}
        stage={stage}
        frameRef={frameRef}
        box={boxRef}
        viewport={viewport}
        clearTick={clearTick}
        note={note}
        setup={!targetId && !url ? <DesignMcpSetupPanel /> : undefined}
        live={live}
        onInteractChange={handleInteractChange}
        requestsOpen={requestsOpen}
        onRequestsOpenChange={setRequestsOpen}
        requestsTriggerRef={requestsBtnRef}
        onDraftCountChange={setDraftCount}
      />
    </aside>
  );
}
