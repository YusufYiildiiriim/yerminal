import { useRef, useState, type CSSProperties } from "react";
import { SnapshotView, snapshotStyle } from "../app-panel/SnapshotView";
import type { SnapshotImage } from "../app-panel/snapshotImage";
import { DesignItemForm, NO_GHOST, type Ghost, type Tool } from "./DesignItemForm";
import { DesignList } from "./DesignList";
import { DesignSurface, type Mark } from "./DesignSurface";
import { DesignToolbar } from "./DesignToolbar";
import { MAX_ITEMS, nextId, replaceItem, type Draft, type Item, type Rect01, type Shape, type Target } from "./designTypes";
import type { useDesign } from "./useDesign";
import "./design.css";

export interface DesignApp { id: string; name: string; kind: Target["kind"] }

type Pending = { area?: Rect01 };
const TOOL_OF: Record<Item["op"], Tool> = { move: "move", resize: "resize", color: "color", text: "text", align: "align", draw: "draw", comment: "comment" };
const NEEDS_AREA: Tool[] = ["move", "resize", "color", "text"];

/**
 * Design mode over the hosted app: the live window is hidden (the dock takes one frozen frame, kept
 * only here and never added to a round), and requests are marked on that frame. Requests pile up
 * in a list and go to the agent as one round.
 */
export function DesignLayer({ image, app, design }: { image: SnapshotImage | null; app: DesignApp | null; design: ReturnType<typeof useDesign> }) {
  const root = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<Tool>("comment");
  const [shape, setShape] = useState<Shape>("rect");
  const [items, setItems] = useState<Item[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [ghost, setGhost] = useState<Ghost>(NO_GHOST);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<number | null>(null);

  const formTool = editing ? TOOL_OF[editing.op] : tool;
  const rounds = design.rounds.filter((round) => round.n !== dismissed);
  const stop = () => { setPending(null); setEditing(null); setGhost(NO_GHOST); };

  const pickTool = (next: Tool) => {
    stop();
    setTool(next);
    if (next === "align") setPending({});
  };

  const onMark = (mark: Mark) => {
    if (editing) return;
    if (mark.kind === "draw") {
      if (items.length >= MAX_ITEMS) return design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
      return setItems([...items, { id: nextId(items), op: "draw", shape: mark.shape, points: mark.points }]);
    }
    if (tool === "align") return;
    if (mark.kind === "click") return tool === "comment" ? (setGhost(NO_GHOST), setPending({})) : undefined;
    if (NEEDS_AREA.includes(tool) || tool === "comment") { setGhost(NO_GHOST); setPending({ area: mark.area }); }
  };

  const submit = (draft: Draft) => {
    if (editing) setItems(replaceItem(items, { ...draft, id: editing.id } as Item));
    else if (items.length >= MAX_ITEMS) design.setMessage(`A round holds at most ${MAX_ITEMS} requests.`);
    else setItems([...items, { ...draft, id: nextId(items) } as Item]);
    stop();
  };

  const edit = (item: Item) => {
    setTool(TOOL_OF[item.op]);
    setEditing(item);
    setPending({ area: item.area });
    setGhost(item.op === "move" ? { ...NO_GHOST, dx: item.dx, dy: item.dy } : item.op === "resize" ? { ...NO_GHOST, dw: item.dw, dh: item.dh } : NO_GHOST);
  };

  const send = async () => {
    if (!app) return;
    const rect = root.current?.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = image?.width ?? Math.max(1, Math.round((rect?.width ?? 1000) * ratio));
    const height = image?.height ?? Math.max(1, Math.round((rect?.height ?? 600) * ratio));
    setBusy(true);
    const saved = await design.send({ app_id: app.id, app_name: app.name, title: app.name, kind: app.kind, window: { width, height } }, items);
    setBusy(false);
    if (saved) { setItems([]); stop(); }
  };

  const frame: CSSProperties = image ? snapshotStyle(image, window.devicePixelRatio || 1) : { inset: 0 };
  const form = pending !== null;
  return (
    <div ref={root} className="design-layer" data-design-layer aria-label="Design layer">
      {image ? <SnapshotView image={image} /> : <p className="app-panel-hidden-note">Taking a frame of the app...</p>}
      <div className="design-frame" style={frame}>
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
      <DesignToolbar tool={formTool} shape={shape} onTool={pickTool} onShape={setShape} onClose={design.close} />
      <div className="design-drawer">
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
      </div>
    </div>
  );
}
