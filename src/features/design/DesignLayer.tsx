import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SnapshotView, snapshotStyle } from "../app-panel/SnapshotView";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignHistory } from "./DesignHistory";
import { DesignItemForm, NO_GHOST, type Ghost, type Tool } from "./DesignItemForm";
import { DesignList } from "./DesignList";
import { DesignTabStrip } from "./DesignTabStrip";
import { DesignSurface, type Mark } from "./DesignSurface";
import { DesignToolbar } from "./DesignToolbar";
import { MAX_ITEMS, nextId, replaceItem, type Draft, type Item, type Rect01, type Shape, type Target } from "./designTypes";
import type { useDesign } from "./useDesign";
import type { DesignViewport } from "./useDesignViewport";
import { DesignViewBar } from "./DesignViewBar";
import "./design.css";

export interface DesignApp { id: string; name: string; kind: Target["kind"]; url?: string }

type Pending = { area?: Rect01; el?: string; part?: string };
/**
 * The element under a click (from the core's last scan of the hosted window): an element of the
 * UI index (`id`) or a part of the window chrome (`part`, e.g. `window:title`).
 */
interface ElementHit { id?: string; part?: string; role: string; name: string; bounds: Rect01 }

/** The element at a point of the frame; null when the window gave no element tree. */
async function elementAt([x, y]: [number, number]): Promise<ElementHit | null> {
  if (!isTauri()) return null;
  try { return await invoke<ElementHit | null>("design_element_at", { x, y }); } catch { return null; }
}
const TOOL_OF: Record<Item["op"], Tool> = { move: "move", resize: "resize", color: "color", text: "text", align: "align", draw: "draw", comment: "comment", behavior: "behavior", redesign: "redesign" };
const NEEDS_AREA: Tool[] = ["move", "resize", "color", "text"];

/**
 * Design tools over a frozen frame of the design target (the frame is kept only here and never
 * added to a round), or over a live web page the design area shows itself: the toolbar on top,
 * the frame filling the stage, and the request/history drawer as a floating popover under the
 * pane header. Requests pile up and go to the agent as one round.
 */
export function DesignLayer({ image, app, design, stage, box, frameRef, viewport, clearTick = 0, note, live, onInteractChange, requestsOpen, onRequestsOpenChange, requestsTriggerRef, onDraftCountChange, setup }: {
  image: SnapshotImage | null;
  app: DesignApp | null;
  design: ReturnType<typeof useDesign>;
  /** The stage box: the design area places the hosted window over it to take the frame. */
  stage: RefObject<HTMLDivElement | null>;
  /** The target box inside the stage: the hosted window or page gets its size. */
  box?: RefObject<HTMLDivElement | null>;
  /** The frame element wrapping the marking surface. */
  frameRef?: RefObject<HTMLDivElement | null>;
  /** Move, zoom and target size of the stage view. */
  viewport?: DesignViewport;
  /** Bumped by Clear to reset draft marks, active form and displayed round. */
  clearTick?: number;
  /** Shown in the stage while there is no frame. */
  note: string;
  /** Shown under the note while there is no target (how to set the design MCP up). */
  setup?: ReactNode;
  /** A live view (a web page) to mark on instead of a frame; it has no element tree. */
  live?: ReactNode;
  /** Called when toolbar Interact mode turns on or off. */
  onInteractChange?: (interacting: boolean) => void;
  /** Whether the Current / History requests popover is open. */
  requestsOpen?: boolean;
  /** Called when the popover should open or close (e.g. auto-open on form, outside click). */
  onRequestsOpenChange?: (open: boolean) => void;
  /** Trigger button ref excluded from outside-click dismissal. */
  requestsTriggerRef?: RefObject<HTMLButtonElement | null>;
  /** Reports the current unsent draft item count to the pane header. */
  onDraftCountChange?: (count: number) => void;
}) {
  const [tool, setTool] = useState<Tool>("comment");
  const [shape, setShape] = useState<Shape>("rect");
  const [items, setItems] = useState<Item[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [ghost, setGhost] = useState<Ghost>(NO_GHOST);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [drawerTab, setDrawerTab] = useState<"current" | "history">("current");
  const [localRequestsOpen, setLocalRequestsOpen] = useState(false);
  const [toolsCollapsed, setToolsCollapsed] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  const popoverOpen = requestsOpen ?? localRequestsOpen;
  const setPopoverOpen = (next: boolean) => {
    if (onRequestsOpenChange) onRequestsOpenChange(next);
    else setLocalRequestsOpen(next);
  };

  useEffect(() => {
    onDraftCountChange?.(items.length);
  }, [items.length, onDraftCountChange]);

  useEffect(() => {
    if (pending !== null || editing !== null) setPopoverOpen(true);
  }, [pending, editing]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (requestsTriggerRef?.current?.contains(target)) return;
      setPopoverOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("mousedown", onOutside);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [popoverOpen, requestsTriggerRef, onRequestsOpenChange]);

  const formTool = editing ? TOOL_OF[editing.op] : tool;
  const rounds = design.rounds.filter((round) => round.n !== dismissed);
  const stop = () => { setPending(null); setEditing(null); setGhost(NO_GHOST); setPicked([]); };


  const targetKey = `${app?.id ?? ""}|${app?.url ?? ""}`;
  useEffect(() => {
    setTool((current) => (current === "interact" ? "comment" : current));
  }, [targetKey]);

  const prevClearTick = useRef(clearTick);
  const latestRoundRef = useRef<number | null>(null);
  latestRoundRef.current = design.rounds.length > 0 ? design.rounds[design.rounds.length - 1].n : null;
  useEffect(() => {
    if (prevClearTick.current === clearTick) return;
    prevClearTick.current = clearTick;
    setItems([]);
    setPending(null);
    setEditing(null);
    setGhost(NO_GHOST);
    setPicked([]);
    setDismissed(latestRoundRef.current);
  }, [clearTick]);

  const pickTool = (next: Tool) => {
    const wasInteract = tool === "interact";
    const willInteract = next === "interact";
    stop();
    setTool(next);
    // Align collects elements; Behavior and Redesign need no area: their form opens at once.
    if (next === "align" || next === "behavior" || next === "redesign") { setPending({}); setDrawerTab("current"); }
    if (wasInteract !== willInteract) onInteractChange?.(willInteract);
  };

  const onClick = async (point: [number, number]) => {
    const hit = live ? null : await elementAt(point);
    if (tool === "align") {
      const id = hit?.id;
      if (!hit || !id) return;
      setPicked((now) => (now.includes(id) ? now : [...now, id]));
      return setPending({ area: hit.bounds });
    }
    if (hit) { setGhost(NO_GHOST); setDrawerTab("current"); return setPending({ area: hit.bounds, el: hit.id, part: hit.part }); }
    if (tool === "comment" || tool === "behavior") { setGhost(NO_GHOST); setDrawerTab("current"); setPending({}); }
  };

  const onMark = (mark: Mark) => {
    if (editing) return;
    if (mark.kind === "draw") {
      if (items.length >= MAX_ITEMS) return design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
      return setItems([...items, { id: nextId(items), op: "draw", shape: mark.shape, points: mark.points }]);
    }
    if (mark.kind === "click") return void onClick(mark.point);
    if (tool === "align") return;
    if (NEEDS_AREA.includes(tool) || tool === "comment" || tool === "behavior") { setGhost(NO_GHOST); setDrawerTab("current"); setPending({ area: mark.area }); }
  };

  const submit = (raw: Draft) => {
    const el = editing?.el ?? pending?.el;
    const part = editing?.part ?? pending?.part;
    const named = el && raw.op !== "align" && raw.op !== "draw" ? ({ ...raw, el } as Draft) : raw;
    const draft = part ? ({ ...named, part } as Draft) : named;
    if (editing) setItems(replaceItem(items, { ...draft, id: editing.id } as Item));
    else if (items.length >= MAX_ITEMS) design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
    else setItems([...items, { ...draft, id: nextId(items) } as Item]);
    stop();
  };

  /** A part of the page tab strip was clicked: start a comment about it. */
  const markPart = (part: string) => {
    if (tool === "interact") onInteractChange?.(false);
    setTool("comment");
    setEditing(null);
    setGhost(NO_GHOST);
    setDrawerTab("current");
    setPending({ part });
  };

  const edit = (item: Item) => {
    if (tool === "interact") onInteractChange?.(false);
    setTool(TOOL_OF[item.op]);
    setEditing(item);
    setPending({ area: item.area, el: item.el, part: item.part });
    setGhost(item.op === "move" ? { ...NO_GHOST, dx: item.dx, dy: item.dy } : item.op === "resize" ? { ...NO_GHOST, dw: item.dw, dh: item.dh } : NO_GHOST);
  };

  const send = async () => {
    if (!app) return;
    // The target's own size (not the zoomed view): the box's layout size, else the stage's.
    const target = box?.current ?? stage.current;
    const ratio = window.devicePixelRatio || 1;
    const width = image?.width ?? Math.max(1, Math.round((target?.offsetWidth || 1000) * ratio));
    const height = image?.height ?? Math.max(1, Math.round((target?.offsetHeight || 600) * ratio));
    setBusy(true);
    const saved = await design.send({ app_id: app.id, app_name: app.name, title: app.name, kind: app.kind, url: app.url, window: { width, height } }, items);
    setBusy(false);
    if (saved) { setItems([]); stop(); }
  };

  const frame: CSSProperties = image && !live ? snapshotStyle(image, window.devicePixelRatio || 1) : { inset: 0 };
  const interacting = tool === "interact";
  const form = pending !== null;
  return (
    <div className="design-layer" data-design-layer aria-label="Design layer">
      <DesignToolbar tool={formTool} shape={shape} onTool={pickTool} onShape={setShape} onClose={design.close} collapsed={toolsCollapsed} onCollapsedChange={setToolsCollapsed} />
      <div className="design-body">
        {app?.kind === "web" && app.url && <DesignTabStrip url={app.url} onPart={markPart} />}
        <div
          ref={stage}
          className="design-stage"
          data-dragging={viewport?.dragging ?? undefined}
          data-space={viewport?.spaceHeld ? "true" : undefined}
          onPointerDownCapture={viewport?.onPointerDownCapture}
          onContextMenu={viewport?.onContextMenu}
        >
          {app ? (
            <>
              <div
                className="design-stage-canvas"
                // The real window cannot be scaled: while interacting the view is shown at 100%.
                style={viewport ? { transform: `translate(${viewport.offset.x}px, ${viewport.offset.y}px) scale(${interacting ? 1 : viewport.zoom})` } : undefined}
              >
                <div
                  ref={box}
                  className="design-target"
                  data-sized={viewport?.size ? "true" : "false"}
                  style={viewport?.size ? { width: `${viewport.size.w}px`, height: `${viewport.size.h}px`, left: `calc(50% - ${viewport.size.w / 2}px)`, top: `calc(50% - ${viewport.size.h / 2}px)` } : undefined}
                >
                  {live}
                  {!live && image && <SnapshotView image={image} />}
                  {(live || image) && (
                    <div ref={frameRef} className="design-frame" style={frame} data-interact={interacting}>
                      <DesignSurface
                        tool={tool}
                        shape={shape}
                        items={items}
                        area={pending?.area}
                        ghost={ghost}
                        highlight={design.highlight}
                        onMark={onMark}
                        onGhost={setGhost}
                      />
                    </div>
                  )}
                  {!live && !image && <p className="app-panel-hidden-note">{note}</p>}
                  {viewport && !interacting && (
                    <>
                      <span className="design-resize" data-edge="right" aria-hidden="true" onPointerDown={(event) => viewport.startResize("right", event)} />
                      <span className="design-resize" data-edge="bottom" aria-hidden="true" onPointerDown={(event) => viewport.startResize("bottom", event)} />
                      <span className="design-resize" data-edge="corner" aria-hidden="true" onPointerDown={(event) => viewport.startResize("corner", event)} />
                    </>
                  )}
                </div>
              </div>
              {viewport && <DesignViewBar viewport={viewport} />}
            </>
          ) : (
            <div>
              <p className="app-panel-hidden-note">{note}</p>
              {setup}
            </div>
          )}
        </div>
      </div>
      {popoverOpen && (
        <div ref={popoverRef} className="design-drawer" role="dialog" aria-label="Design requests">
          <div className="design-drawer-tabs" role="tablist" aria-label="Design drawer">
            <button
              type="button"
              role="tab"
              className="design-drawer-tab"
              aria-selected={drawerTab === "current"}
              onClick={() => setDrawerTab("current")}
            >
              Current
            </button>
            <button
              type="button"
              role="tab"
              className="design-drawer-tab"
              aria-selected={drawerTab === "history"}
              onClick={() => setDrawerTab("history")}
            >
              History ({design.rounds.length})
            </button>
          </div>
          {drawerTab === "history" ? (
            <DesignHistory rounds={design.rounds} />
          ) : (
            <>
              {design.message && <p className="design-message" role="status">{design.message}</p>}
              {!design.project && <p className="design-message" role="status">No project yet. Ask the agent to open design mode; requests you add stay here meanwhile.</p>}
              {form && (
                <DesignItemForm
                  key={editing?.id ?? `${formTool}-${pending?.area ? "a" : "n"}-${pending?.part ?? ""}`}
                  tool={formTool}
                  area={pending?.area}
                  initial={editing ?? undefined}
                  ghost={ghost}
                  onGhost={setGhost}
                  onSubmit={submit}
                  onCancel={stop}
                  picked={picked}
                />
              )}
              {!form && (
                <DesignList
                  items={items}
                  rounds={rounds}
                  canSend={design.project !== null && app !== null}
                  busy={busy}
                  onEdit={edit}
                  onRemove={(id) => setItems(items.filter((item) => item.id !== id))}
                  onSend={() => void send()}
                  onApprove={(n) => void design.approve(n)}
                  onNewRound={() => setDismissed(rounds.length > 0 ? rounds[rounds.length - 1].n : null)}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
