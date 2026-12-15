import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SnapshotView, snapshotStyle } from "../app-panel/SnapshotView";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignHistory } from "./DesignHistory";
import { DesignItemForm, NO_GHOST, type Ghost, type Tool } from "./DesignItemForm";
import { DesignList } from "./DesignList";
import { DesignSurface, type Mark } from "./DesignSurface";
import { DesignToolbar } from "./DesignToolbar";
import { MAX_ITEMS, nextId, replaceItem, type Draft, type Item, type Rect01, type Shape, type Target } from "./designTypes";
import type { useDesign } from "./useDesign";
import type { DesignStagePan } from "./useDesignStagePan";
import "./design.css";

export interface DesignApp { id: string; name: string; kind: Target["kind"]; url?: string }

type Pending = { area?: Rect01; el?: string };
/** The element under a click (from the core's last scan of the hosted window). */
interface ElementHit { id: string; role: string; name: string; bounds: Rect01 }

/** The element at a point of the frame; null when the window gave no element tree. */
async function elementAt([x, y]: [number, number]): Promise<ElementHit | null> {
  if (!isTauri()) return null;
  try { return await invoke<ElementHit | null>("design_element_at", { x, y }); } catch { return null; }
}
const TOOL_OF: Record<Item["op"], Tool> = { move: "move", resize: "resize", color: "color", text: "text", align: "align", draw: "draw", comment: "comment" };
const NEEDS_AREA: Tool[] = ["move", "resize", "color", "text"];

/**
 * Design tools over a frozen frame of the design target (the frame is kept only here and never
 * added to a round), or over a live web page the design area shows itself: the toolbar on top,
 * the frame filling the stage, and the request/history drawer as a floating popover under the
 * pane header. Requests pile up and go to the agent as one round.
 */
export function DesignLayer({ image, app, design, stage, frameRef, pan, clearTick = 0, note, live, onInteractChange, requestsOpen, onRequestsOpenChange, requestsTriggerRef, onDraftCountChange }: {
  image: SnapshotImage | null;
  app: DesignApp | null;
  design: ReturnType<typeof useDesign>;
  /** The stage box: the design area places the hosted window over it to take the frame. */
  stage: RefObject<HTMLDivElement | null>;
  /** The frame element wrapping the marking surface (follows pan for desktop targets). */
  frameRef?: RefObject<HTMLDivElement | null>;
  /** Drag-to-pan state for desktop targets so snapshot and marks move together. */
  pan?: DesignStagePan;
  /** Bumped by Clear to reset draft marks, active form and displayed round. */
  clearTick?: number;
  /** Shown in the stage while there is no frame. */
  note: string;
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
    if (next === "align") { setPending({}); setDrawerTab("current"); }
    if (wasInteract !== willInteract) onInteractChange?.(willInteract);
  };

  const onClick = async (point: [number, number]) => {
    const hit = live ? null : await elementAt(point);
    if (tool === "align") {
      if (!hit) return;
      setPicked((now) => (now.includes(hit.id) ? now : [...now, hit.id]));
      return setPending({ area: hit.bounds });
    }
    if (hit) { setGhost(NO_GHOST); setDrawerTab("current"); return setPending({ area: hit.bounds, el: hit.id }); }
    if (tool === "comment") { setGhost(NO_GHOST); setDrawerTab("current"); setPending({}); }
  };

  const onMark = (mark: Mark) => {
    if (editing) return;
    if (mark.kind === "draw") {
      if (items.length >= MAX_ITEMS) return design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
      return setItems([...items, { id: nextId(items), op: "draw", shape: mark.shape, points: mark.points }]);
    }
    if (mark.kind === "click") return void onClick(mark.point);
    if (tool === "align") return;
    if (NEEDS_AREA.includes(tool) || tool === "comment") { setGhost(NO_GHOST); setDrawerTab("current"); setPending({ area: mark.area }); }
  };

  const submit = (raw: Draft) => {
    const el = editing?.el ?? pending?.el;
    const draft = el && raw.op !== "align" && raw.op !== "draw" ? ({ ...raw, el } as Draft) : raw;
    if (editing) setItems(replaceItem(items, { ...draft, id: editing.id } as Item));
    else if (items.length >= MAX_ITEMS) design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
    else setItems([...items, { ...draft, id: nextId(items) } as Item]);
    stop();
  };

  const edit = (item: Item) => {
    if (tool === "interact") onInteractChange?.(false);
    setTool(TOOL_OF[item.op]);
    setEditing(item);
    setPending({ area: item.area, el: item.el });
    setGhost(item.op === "move" ? { ...NO_GHOST, dx: item.dx, dy: item.dy } : item.op === "resize" ? { ...NO_GHOST, dw: item.dw, dh: item.dh } : NO_GHOST);
  };

  const send = async () => {
    if (!app) return;
    const rect = stage.current?.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = image?.width ?? Math.max(1, Math.round((rect?.width ?? 1000) * ratio));
    const height = image?.height ?? Math.max(1, Math.round((rect?.height ?? 600) * ratio));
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
      <DesignToolbar tool={formTool} shape={shape} onTool={pickTool} onShape={setShape} onClose={design.close} />
      <div className="design-body">
        <div ref={stage} className="design-stage">
          {live ? (
            <>
              {live}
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
            </>
          ) : image ? (
            <>
              <div
                className="design-stage-canvas"
                data-dragging={pan?.dragging ? "true" : "false"}
                style={pan ? { transform: `translate(${pan.offset.x}px, ${pan.offset.y}px)` } : undefined}
              >
                <SnapshotView image={image} />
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
              </div>
              {pan && (
                <div className="design-pan-bar">
                  <button
                    type="button"
                    className="design-pan-handle"
                    aria-label="Drag to pan stage"
                    title="Drag to move · Double-click to reset"
                    data-dragging={pan.dragging ? "true" : "false"}
                    onPointerDown={pan.onPointerDown}
                    onDoubleClick={pan.reset}
                  >
                    Move
                  </button>
                  {pan.moved && (
                    <button
                      type="button"
                      className="design-pan-reset"
                      aria-label="Reset stage position"
                      onClick={pan.reset}
                    >
                      Reset
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="app-panel-hidden-note">{note}</p>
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
                  key={editing?.id ?? `${formTool}-${pending?.area ? "a" : "n"}`}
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
