import type { AppEdge } from "./appPlacement";

const EDGES: readonly AppEdge[] = ["left", "right", "top", "bottom"];

const LABELS: Record<AppEdge, string> = {
  left: "Drop left of terminals",
  right: "Drop right of terminals",
  top: "Drop above terminals",
  bottom: "Drop below terminals",
};

/**
 * The drop zones of the stage while an app is dragged over it: one band per edge, the band under
 * the pointer is active and names the split it will make. Drawn over the stage; it takes no pointer.
 */
export function AppDropGuide({ zone }: { zone: AppEdge | null }) {
  return (
    <div className="app-drop-guide" aria-hidden="true">
      {EDGES.map((edge) => (
        <div key={edge} className="app-drop-zone" data-zone={edge} data-active={zone === edge ? "true" : "false"} />
      ))}
      {zone && <div className="app-drop-label">{LABELS[zone]}</div>}
    </div>
  );
}
