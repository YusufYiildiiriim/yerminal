import { useEffect, useState, type FormEvent } from "react";
import { isElementId, isHex, type AlignKind, type ColorProp, type Draft, type Item, type Rect01 } from "./designTypes";

export type Tool = "interact" | "move" | "resize" | "color" | "text" | "align" | "draw" | "comment" | "behavior" | "redesign";

/** Pixel change of the ghost preview (the layer draws it, the form shows and types the numbers). */
export interface Ghost { dx: number; dy: number; dw: number; dh: number }
export const NO_GHOST: Ghost = { dx: 0, dy: 0, dw: 0, dh: 0 };

const ALIGNS: AlignKind[] = ["left", "right", "top", "bottom", "center_h", "center_v"];
const PROPS: { id: ColorProp; label: string }[] = [{ id: "fg", label: "Text" }, { id: "bg", label: "Background" }, { id: "border", label: "Border" }];

const whole = (value: string) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);

/**
 * The details of one request: the area was drawn on the frame, the rest is typed here. It makes the
 * item the core's schema describes (or says what is wrong); it is also how a listed item is edited.
 */
export function DesignItemForm({ tool, area, initial, ghost, onGhost, onSubmit, onCancel, picked }: {
  tool: Tool;
  area?: Rect01;
  initial?: Item;
  ghost: Ghost;
  onGhost: (next: Ghost) => void;
  onSubmit: (item: Draft) => void;
  onCancel: () => void;
  /** Elements clicked on the frame (Align collects them instead of typed ids). */
  picked?: string[];
}) {
  const [prop, setProp] = useState<ColorProp>(initial?.op === "color" ? initial.prop : "fg");
  const [from, setFrom] = useState(initial?.op === "color" ? initial.from ?? "" : initial?.op === "text" ? initial.from : "");
  const [to, setTo] = useState(initial?.op === "color" ? initial.to : initial?.op === "text" ? initial.to : "#f59e0b");
  const [align, setAlign] = useState<AlignKind>(initial?.op === "align" ? initial.align : "left");
  const [gap, setGap] = useState(initial?.op === "align" && initial.gap !== undefined ? String(initial.gap) : "");
  const [els, setEls] = useState(initial?.op === "align" ? initial.els.join(", ") : "");
  useEffect(() => { if (picked && picked.length > 0) setEls(picked.join(", ")); }, [picked]);
  const [comment, setComment] = useState(initial?.comment ?? "");
  const [trigger, setTrigger] = useState(initial?.op === "behavior" ? initial.trigger ?? "" : "");
  const [steps, setSteps] = useState(initial?.op === "behavior" ? initial.steps ?? "" : "");
  const [expected, setExpected] = useState(initial?.op === "behavior" ? initial.expected ?? "" : "");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (tool === "interact") return;
    const base = { id: initial?.id, area: initial?.area ?? area, comment: comment.trim() || undefined };
    const fail = (text: string) => setError(text);
    if (initial?.op === "draw") return onSubmit({ ...initial, comment: base.comment });
    switch (tool) {
      case "move": return onSubmit({ ...base, op: "move", dx: ghost.dx, dy: ghost.dy });
      case "resize": return onSubmit({ ...base, op: "resize", dw: ghost.dw, dh: ghost.dh });
      case "color": {
        if (!isHex(to)) return fail("The new color must be #rrggbb");
        if (from.trim() && !isHex(from.trim())) return fail("The old color must be #rrggbb");
        return onSubmit({ ...base, op: "color", prop, from: from.trim() || undefined, to });
      }
      case "text":
        if (!to.trim()) return fail("Type the new text");
        return onSubmit({ ...base, op: "text", from, to });
      case "align": {
        const ids = els.split(/[\s,]+/).filter(Boolean);
        if (ids.length < 2 || ids.some((id) => !isElementId(id))) return fail("Give two or more element ids like E12, E13");
        return onSubmit({ ...base, area: undefined, op: "align", els: ids, align, gap: gap.trim() ? Math.max(0, whole(gap)) : undefined });
      }
      case "comment":
        if (!comment.trim()) return fail("Write the comment");
        return onSubmit({ ...base, op: "comment" });
      case "redesign":
        if (!comment.trim()) return fail("Say how the screen should change");
        return onSubmit({ id: base.id, comment: comment.trim(), op: "redesign" });
      case "behavior": {
        if (!comment.trim()) return fail("Say what happens");
        const text = (value: string) => value.trim() || undefined;
        return onSubmit({ ...base, op: "behavior", trigger: text(trigger), steps: text(steps), expected: text(expected) });
      }
      default: return undefined;
    }
  };

  if (tool === "interact") return null;

  const onlyNote = initial?.op === "draw";
  return (
    <form className="design-form" onSubmit={submit} aria-label="Request details">
      {!onlyNote && tool === "move" && (
        <div className="design-row">
          <label>X px<input type="number" value={ghost.dx} onChange={(e) => onGhost({ ...ghost, dx: whole(e.target.value) })} /></label>
          <label>Y px<input type="number" value={ghost.dy} onChange={(e) => onGhost({ ...ghost, dy: whole(e.target.value) })} /></label>
        </div>
      )}
      {!onlyNote && tool === "resize" && (
        <div className="design-row">
          <label>Width px<input type="number" value={ghost.dw} onChange={(e) => onGhost({ ...ghost, dw: whole(e.target.value) })} /></label>
          <label>Height px<input type="number" value={ghost.dh} onChange={(e) => onGhost({ ...ghost, dh: whole(e.target.value) })} /></label>
        </div>
      )}
      {!onlyNote && tool === "color" && (
        <>
          <label>Part<select value={prop} onChange={(e) => setProp(e.target.value as ColorProp)}>{PROPS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <div className="design-row">
            <label>Old<input type="text" value={from} placeholder="#rrggbb" onChange={(e) => setFrom(e.target.value)} /></label>
            <label>New<input type="color" value={isHex(to) ? to : "#000000"} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        </>
      )}
      {!onlyNote && tool === "text" && (
        <>
          <label>Old text<input type="text" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>New text<input type="text" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </>
      )}
      {!onlyNote && tool === "align" && (
        <>
          <label>Align<select value={align} onChange={(e) => setAlign(e.target.value as AlignKind)}>{ALIGNS.map((a) => <option key={a} value={a}>{a.replace("_", " ")}</option>)}</select></label>
          <div className="design-row">
            <label>Elements<input type="text" value={els} placeholder="E12, E13" onChange={(e) => setEls(e.target.value)} /></label>
            <label>Gap px<input type="number" min={0} value={gap} placeholder="-" onChange={(e) => setGap(e.target.value)} /></label>
          </div>
        </>
      )}
      {!onlyNote && tool === "behavior" ? (
        <>
          <label>What happens<textarea rows={2} value={comment} placeholder="The layout jumps for a moment" onChange={(e) => setComment(e.target.value)} /></label>
          <label>When<input type="text" value={trigger} placeholder="Home -> Settings, after saving, on resize..." onChange={(e) => setTrigger(e.target.value)} /></label>
          <label>Steps (optional)<textarea rows={2} value={steps} onChange={(e) => setSteps(e.target.value)} /></label>
          <label>Expected (optional)<input type="text" value={expected} onChange={(e) => setExpected(e.target.value)} /></label>
        </>
      ) : (
        <label>{tool === "redesign" ? "How should the whole screen change?" : tool === "comment" && !onlyNote ? "Comment" : "Note (optional)"}<textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      )}
      {error && <p className="design-error" role="alert">{error}</p>}
      <div className="design-row design-actions">
        <button type="submit" className="app-panel-name-button">{initial ? "Save" : "Add"}</button>
        <button type="button" className="app-panel-name-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
