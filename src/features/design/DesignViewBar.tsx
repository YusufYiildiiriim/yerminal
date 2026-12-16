import { DESIGN_PRESETS, presetOf, type DesignPreset } from "./designViewport";
import type { DesignViewport } from "./useDesignViewport";

const HINT = "Space+drag or middle-drag: move · Space+right-drag or the edges: resize · Ctrl+wheel: zoom";

/** The stage's view controls: the target size (real), the zoom (view only), Fit and reset. */
export function DesignViewBar({ viewport }: { viewport: DesignViewport }) {
  const preset = presetOf(viewport.size);
  const percent = Math.round(viewport.zoom * 100);
  return (
    <div className="design-view-bar" role="group" aria-label="Stage view" title={HINT}>
      <select
        aria-label="Target size"
        value={preset}
        onChange={(event) => viewport.setPreset(event.target.value as DesignPreset["id"])}
      >
        {DESIGN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        {preset === "custom" && viewport.size && <option value="custom" disabled>{`${viewport.size.w}×${viewport.size.h}`}</option>}
      </select>
      <button type="button" className="design-view-btn" aria-label="Zoom out" onClick={() => viewport.setZoom(viewport.zoom / 1.25)}>−</button>
      <span className="design-view-zoom" aria-live="polite" aria-label="Zoom">{percent}%</span>
      <button type="button" className="design-view-btn" aria-label="Zoom in" onClick={() => viewport.setZoom(viewport.zoom * 1.25)}>+</button>
      <button type="button" className="design-view-btn" aria-label="Fit target in stage" onClick={viewport.fit}>Fit</button>
      {viewport.moved && <button type="button" className="design-view-btn" aria-label="Reset stage view" onClick={viewport.reset}>100%</button>}
    </div>
  );
}
