import type { Shape } from "./designTypes";
import type { Tool } from "./DesignItemForm";

const TOOLS: { id: Tool; label: string; hint?: string }[] = [
  { id: "interact", label: "Interact", hint: "Click and navigate the app" },
  { id: "move", label: "Move" },
  { id: "resize", label: "Resize" },
  { id: "color", label: "Color" },
  { id: "text", label: "Text" },
  { id: "align", label: "Align" },
  { id: "draw", label: "Draw" },
  { id: "comment", label: "Comment" },
];
const SHAPES: { id: Shape; label: string }[] = [
  { id: "rect", label: "Box" },
  { id: "arrow", label: "Arrow" },
  { id: "line", label: "Line" },
  { id: "path", label: "Free" },
];

export function DesignToolbar({ tool, shape, onTool, onShape, onClose }: {
  tool: Tool;
  shape: Shape;
  onTool: (tool: Tool) => void;
  onShape: (shape: Shape) => void;
  onClose: () => void;
}) {
  return (
    <div className="design-toolbar" role="toolbar" aria-label="Design tools">
      {TOOLS.map((t) => (
        <button key={t.id} type="button" className="design-tool" title={t.hint} aria-pressed={tool === t.id} onClick={() => onTool(t.id)}>{t.label}</button>
      ))}
      {tool === "draw" && (
        <select aria-label="Drawing shape" value={shape} onChange={(e) => onShape(e.target.value as Shape)}>
          {SHAPES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      )}
      <button type="button" className="design-tool design-exit" onClick={onClose}>Done</button>
    </div>
  );
}
