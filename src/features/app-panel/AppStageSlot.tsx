import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { AppPlacementMenu } from "./AppPlacementMenu";
import {
  DIVIDER_PX,
  FREE_KEY_STEP,
  backFromFull,
  clampFreeRect,
  fitRatio,
  freeCardStyle,
  placementForOption,
  ratioFromPointer,
  resizeFreeRect,
  splitPlacement,
  type AppEdge,
  type AppPlacement,
  type Box,
  type FreeHandle,
  type TerminalLayoutKind,
} from "./appPlacement";
import "./app-stage.css";

/** One step of the split ratio from the keyboard (a fifth of the room is too coarse). */
const RATIO_STEP = 0.05;

/** The key that moves the divider so the app side grows, per edge; the opposite key shrinks it. */
const GROW_KEY: Record<AppEdge, string> = { left: "ArrowRight", right: "ArrowLeft", top: "ArrowDown", bottom: "ArrowUp" };
const SHRINK_KEY: Record<AppEdge, string> = { left: "ArrowLeft", right: "ArrowRight", top: "ArrowUp", bottom: "ArrowDown" };

/** Arrow keys on the card header: the direction of one step (Shift resizes instead, from the south-east corner). */
const ARROW_STEP: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const FREE_HANDLES: FreeHandle[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/** The app slot and the divider sit before the terminal area on the left and top edges, after it on the right and bottom. */
export function stageOrder(edge: AppEdge): { slot: number; divider: number } {
  return edge === "left" || edge === "top" ? { slot: -2, divider: -1 } : { slot: 2, divider: 1 };
}

function boxOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/**
 * The hosted app inside the center stage: a header (title, placement menu, back to the terminals in
 * full mode), the content box the native window is laid over, and the controls of its placement:
 * a divider in split mode; in free mode a header that moves the card (pointer or arrow keys), and
 * eight handles (four edges, four corners) that resize it. Changes are sent to `onChange` when they
 * end; the live value is shown meanwhile.
 */
export function AppStageSlot({ placement, title, layout, contentRef, stageHost, onChange, onGeometry, children }: {
  placement: AppPlacement;
  title: string;
  layout: TerminalLayoutKind;
  contentRef: RefObject<HTMLDivElement | null>;
  stageHost?: HTMLElement | null;
  onChange: (placement: AppPlacement) => void;
  /** Called while a live card or divider value changes, so the hosted window can follow the box. */
  onGeometry?: () => void;
  children?: ReactNode;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [live, setLive] = useState<AppPlacement | null>(null);
  const liveRef = useRef<AppPlacement | null>(null);
  const dividerDragging = useRef(false);
  const freeDrag = useRef<{ kind: "move" | FreeHandle; x: number; y: number; start: Box } | null>(null);
  const shown = live ?? placement;
  /** The stage's size as last measured, so the divider's value follows a resized stage. */
  const [stageSize, setStageSize] = useState<Box | null>(null);

  const stageBox = (): Box => {
    const element = stageHost ?? sectionRef.current?.parentElement;
    return element ? boxOf(element) : { x: 0, y: 0, width: 0, height: 0 };
  };

  useLayoutEffect(() => {
    const element = stageHost ?? sectionRef.current?.parentElement;
    if (!element) return;
    const measure = () => setStageSize(boxOf(element));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [stageHost]);

  const setLiveValue = (next: AppPlacement) => {
    liveRef.current = next;
    setLive(next);
    onGeometry?.();
  };

  /** Ends a drag and returns the value it reached (null when nothing changed). */
  const endLive = (): AppPlacement | null => {
    const next = liveRef.current;
    liveRef.current = null;
    setLive(null);
    return next;
  };

  /** Escape and a pointer cancel drop the live value: the start value comes back and nothing is committed. */
  const cancelDrag = () => {
    dividerDragging.current = false;
    freeDrag.current = null;
    liveRef.current = null;
    setLive(null);
  };

  // Escape ends a drag that is moving; the listener lives only while there is a live value.
  const gesturing = live !== null;
  useEffect(() => {
    if (!gesturing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // cancelDrag only touches refs and the state setter, so it does not need to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gesturing]);

  /**
   * The stored ratio only changes when the user moves the visible split: a step or drag that ends on the
   * share the stage already shows (a narrow stage, a no-op step at the fitted bound) commits nothing, so the
   * stored ratio comes back once the stage widens. A real move commits the new visible share.
   */
  const commitSplit = (next: AppPlacement | null) => {
    if (!next || next.mode !== "split" || placement.mode !== "split") return;
    const visible = fitRatio(placement.ratio, stageBox(), placement.edge);
    if (Math.abs(next.ratio - visible) < 1e-9) return;
    onChange(next);
  };

  /** The capture went away (released or stolen): the drag ends and its live value is committed. */
  const onDividerLostCapture = () => {
    if (!dividerDragging.current) return;
    dividerDragging.current = false;
    commitSplit(endLive());
  };

  const onFreeLostCapture = () => {
    if (!freeDrag.current) return;
    freeDrag.current = null;
    const next = endLive();
    if (next) onChange(next);
  };

  const onDividerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (placement.mode !== "split") return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dividerDragging.current = true;
  };

  const onDividerPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dividerDragging.current || placement.mode !== "split") return;
    const pointer = placement.edge === "left" || placement.edge === "right" ? event.clientX : event.clientY;
    const box = stageBox();
    setLiveValue(splitPlacement(placement.edge, fitRatio(ratioFromPointer(box, placement.edge, pointer), box, placement.edge)));
  };

  const onDividerPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dividerDragging.current) return;
    dividerDragging.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    commitSplit(endLive());
  };

  const onDividerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (placement.mode !== "split") return;
    const step = event.key === GROW_KEY[placement.edge] ? RATIO_STEP : event.key === SHRINK_KEY[placement.edge] ? -RATIO_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    // The step starts from the share the stage shows, not the stored ratio, so each key press moves the divider.
    const box = stageBox();
    const visible = fitRatio(placement.ratio, box, placement.edge);
    commitSplit(splitPlacement(placement.edge, fitRatio(visible + step, box, placement.edge)));
  };

  const beginFree = (kind: "move" | FreeHandle, event: ReactPointerEvent<HTMLElement>) => {
    if (placement.mode !== "free") return;
    // The header's own buttons (the placement menu, back) keep their clicks.
    if (kind === "move" && (event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // The card starts from the box it is shown at (a stored box past a shrunken stage edge is clamped first).
    freeDrag.current = { kind, x: event.clientX, y: event.clientY, start: clampFreeRect(placement.rect, stageBox()) };
  };

  const onFreePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = freeDrag.current;
    if (!drag || placement.mode !== "free") return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const box = stageBox();
    const rect = drag.kind === "move"
      ? clampFreeRect({ ...drag.start, x: drag.start.x + dx, y: drag.start.y + dy }, box)
      : resizeFreeRect(drag.start, drag.kind, dx, dy, box);
    setLiveValue({ mode: "free", rect });
  };

  const onFreePointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!freeDrag.current) return;
    freeDrag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const next = endLive();
    if (next) onChange(next);
  };

  /** Keys on the card header: arrows move the card by FREE_KEY_STEP, Shift+arrows resize it from the south-east corner. */
  const onFreeKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (placement.mode !== "free") return;
    // Keys on the placement menu's buttons belong to the menu.
    if ((event.target as HTMLElement).closest("button")) return;
    const direction = ARROW_STEP[event.key];
    if (!direction) return;
    event.preventDefault();
    const dx = direction[0] * FREE_KEY_STEP;
    const dy = direction[1] * FREE_KEY_STEP;
    const box = stageBox();
    const visible = clampFreeRect(placement.rect, box);
    const rect = event.shiftKey
      ? resizeFreeRect(visible, "se", dx, dy, box)
      : clampFreeRect({ ...visible, x: visible.x + dx, y: visible.y + dy }, box);
    onChange({ mode: "free", rect });
  };

  const horizontal = shown.mode === "split" && (shown.edge === "left" || shown.edge === "right");
  const style: CSSProperties = shown.mode === "split"
    ? { order: stageOrder(shown.edge).slot, flexBasis: `calc((100% - ${DIVIDER_PX}px) * ${shown.ratio})` }
    : shown.mode === "free"
      ? freeCardStyle(shown.rect)
      : {};
  const free = shown.mode === "free";

  return (
    <>
      {shown.mode === "split" && (
        <div
          className="app-stage-divider"
          role="separator"
          aria-label="Resize app split"
          aria-orientation={horizontal ? "vertical" : "horizontal"}
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(fitRatio(shown.ratio, stageSize ?? { x: 0, y: 0, width: 0, height: 0 }, shown.edge) * 100)}
          tabIndex={0}
          data-edge={shown.edge}
          style={{ order: stageOrder(shown.edge).divider }}
          onKeyDown={onDividerKeyDown}
          onPointerDown={onDividerPointerDown}
          onPointerMove={onDividerPointerMove}
          onPointerUp={onDividerPointerUp}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={onDividerLostCapture}
        />
      )}
      <section
        ref={sectionRef}
        className="app-stage-slot"
        data-placement={shown.mode}
        data-edge={shown.mode === "split" ? shown.edge : undefined}
        aria-label={`App: ${title}`}
        style={style}
        onPointerMove={onFreePointerMove}
        onPointerUp={onFreePointerUp}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={onFreeLostCapture}
      >
        <header
          className="app-stage-header"
          role={free ? "group" : undefined}
          tabIndex={free ? 0 : undefined}
          aria-label={free ? "Move or resize app card" : undefined}
          onKeyDown={onFreeKeyDown}
          onPointerDown={(event) => beginFree("move", event)}
        >
          <span className="app-stage-title">{title}</span>
          {shown.mode === "full" && (
            <button className="app-stage-back" type="button" onClick={() => onChange(backFromFull(placement, layout))}>Back to terminals</button>
          )}
          <AppPlacementMenu
            layout={layout}
            current={placement}
            onSelect={(id) => onChange(placementForOption(id, stageBox(), placement))}
          />
        </header>
        <div ref={contentRef} className="app-stage-content" aria-label="App content">{children}</div>
        {free && FREE_HANDLES.map((handle) => (
          <div
            key={handle}
            className={`app-stage-resize app-stage-resize-${handle}`}
            data-handle={handle}
            aria-hidden={true}
            onPointerDown={(event) => beginFree(handle, event)}
          />
        ))}
      </section>
    </>
  );
}
