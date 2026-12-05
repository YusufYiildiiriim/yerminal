import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { PointerMenu, type PointerMenuTarget } from "../workspace/PointerMenu";
import type { TerminalExitOptions } from "./TerminalPane";
import { FloatingTerminalDockGuides } from "./FloatingTerminalLayoutControls";
import { useFloatingTerminalLayout, type TerminalDockEdge, type TerminalLayoutMode } from "./floatingTerminalLayout";
import { PaneRenameInput, TerminalPaneMenu } from "./TerminalPaneMenu";
import type { TerminalGroup } from "./terminalWorkspaceActions";
import type { LayoutNode, TerminalSession } from "./terminalTypes";
import { getLayoutGeometry, getMinimumTerminalLayoutWidth, terminalMenuItems, type LayoutDividerInfo, type LayoutRect } from "./terminalLayoutTree";

const TerminalPane = lazy(() => import("./TerminalPane"));

type TerminalWorkspaceLayoutProps = {
  layout: LayoutNode | null;
  focusedTerminalId: string | null;
  terminals: TerminalSession[];
  visibleTerminalIds: string[];
  workspaceId: string;
  onDockToTiledLayout: (sessionId: string, edge: TerminalDockEdge) => void;
  onModeState: (mode: TerminalLayoutMode, setMode: (mode: TerminalLayoutMode) => void) => void;
  activeTerminalId: string | null;
  onLinkHint?: (message: string) => void;
  onFocus: (sessionId: string) => void;
  onExit: (sessionId: string, options?: TerminalExitOptions) => void;
  onClose: (sessionId: string) => void;
  onMove: (sourceId: string, targetId: string) => void;
  onResize: (splitId: string, ratio: number) => void;
  groups: TerminalGroup[];
  activeGroupId: string;
  editingTerminalId: string | null;
  terminalNameDraft: string;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  onBeginRename: (terminal: TerminalSession) => void;
  onChangeRenameDraft: (value: string) => void;
  onSaveRename: () => void;
  onCancelRename: () => void;
  onMoveToGroup: (sessionId: string, groupId: string) => void;
  onSplit: (terminalId: string) => void;
  onShowAll: () => void;
};

export function TerminalWorkspaceLayout({ layout, focusedTerminalId, terminals, visibleTerminalIds, workspaceId, onDockToTiledLayout, onModeState, activeTerminalId, onLinkHint, onFocus, onExit, onClose, onMove, onResize, groups, activeGroupId, editingTerminalId, terminalNameDraft, nameInputRef, onBeginRename, onChangeRenameDraft, onSaveRename, onCancelRename, onMoveToGroup, onSplit, onShowAll }: TerminalWorkspaceLayoutProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scrollportRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef(new Map<string, HTMLDivElement>());
  const paneDragRef = useRef<{ sourceId: string; pointerId: number; startX: number; startY: number; started: boolean } | null>(null);
  const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null);
  const [dropTargetPaneId, setDropTargetPaneId] = useState<string | null>(null);
  const floatingLayout = useFloatingTerminalLayout(workspaceId, visibleTerminalIds, onDockToTiledLayout);
  useEffect(() => onModeState(floatingLayout.mode, floatingLayout.setMode), [floatingLayout.mode, floatingLayout.setMode, onModeState]);
  const tiledAllTerminals = !focusedTerminalId && floatingLayout.mode === "tiled" && Boolean(layout);
  const minimumTiledWidth = layout ? getMinimumTerminalLayoutWidth(layout) : 0;
  const geometry = useMemo(() => {
    if (focusedTerminalId && visibleTerminalIds.includes(focusedTerminalId)) return { panes: new Map([[focusedTerminalId, { x: 0, y: 0, width: 100, height: 100 }]]), dividers: [] };
    if (floatingLayout.mode === "floating") {
      const panes = new Map<string, LayoutRect>();
      for (const terminalId of visibleTerminalIds) {
        const rect = floatingLayout.positions[terminalId];
        if (rect) panes.set(terminalId, rect);
      }
      return { panes, dividers: [] };
    }
    if (layout) return getLayoutGeometry(layout);
    const panes = new Map<string, LayoutRect>();
    if (activeTerminalId) panes.set(activeTerminalId, { x: 0, y: 0, width: 100, height: 100 });
    return { panes, dividers: [] };
  }, [activeTerminalId, focusedTerminalId, floatingLayout.mode, floatingLayout.positions, layout, visibleTerminalIds.join("\u0000")]);

  const activePaneVisible = Boolean(activeTerminalId && geometry.panes.has(activeTerminalId));

  useEffect(() => {
    const scrollport = scrollportRef.current;
    if (!scrollport || !tiledAllTerminals || !activeTerminalId || !activePaneVisible) return;

    const revealActivePane = () => {
      const pane = paneRefs.current.get(activeTerminalId);
      if (!pane) return;
      const viewport = scrollport.getBoundingClientRect();
      const bounds = pane.getBoundingClientRect();
      if (bounds.left < viewport.left) {
        scrollport.scrollBy({ left: bounds.left - viewport.left, behavior: "smooth" });
      } else if (bounds.right > viewport.right) {
        scrollport.scrollBy({ left: bounds.right - viewport.right, behavior: "smooth" });
      }
    };

    const frameId = window.requestAnimationFrame(revealActivePane);
    const observer = new ResizeObserver(() => window.requestAnimationFrame(revealActivePane));
    observer.observe(scrollport);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [activeTerminalId, activePaneVisible, tiledAllTerminals]);

  const findPaneAtPoint = (clientX: number, clientY: number, sourceId: string) => {
    for (const [paneId, pane] of paneRefs.current) {
      if (paneId === sourceId || !geometry.panes.has(paneId)) continue;
      const bounds = pane.getBoundingClientRect();
      if (clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom) return paneId;
    }
    return null;
  };

  const finishPaneDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = paneDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const targetId = drag.started ? findPaneAtPoint(event.clientX, event.clientY, drag.sourceId) : null;
    paneDragRef.current = null;
    setDraggingPaneId(null);
    setDropTargetPaneId(null);
    if (drag.started && targetId) onMove(drag.sourceId, targetId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const [paneMenu, setPaneMenu] = useState<PointerMenuTarget | null>(null);
  const closePaneMenu = useCallback(() => setPaneMenu(null), []);
  const openPaneMenu = (terminal: TerminalSession, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setPaneMenu({
      x: event.clientX,
      y: event.clientY,
      label: `${terminal.name} actions`,
      items: terminalMenuItems(groups.filter((group) => group.id !== activeGroupId), {
        onRename: () => onBeginRename(terminal),
        onMove: (groupId) => onMoveToGroup(terminal.id, groupId),
        onSplit: () => onSplit(terminal.id),
        onClose: () => onClose(terminal.id),
      }),
    });
  };

  return <div className={`terminal-layout-scrollport${tiledAllTerminals ? " is-tiled" : ""}`} ref={scrollportRef}>
  <PointerMenu target={paneMenu} onClose={closePaneMenu} />
  <div className={`terminal-layout-surface ${floatingLayout.mode === "floating" ? "floating-terminal-canvas" : ""}${tiledAllTerminals ? " tiled-scroll-canvas" : ""}`} style={tiledAllTerminals ? { "--terminal-layout-min-width": `${minimumTiledWidth}px` } as CSSProperties : undefined} ref={(element) => { surfaceRef.current = element; floatingLayout.surfaceRef.current = element; }} data-mode={floatingLayout.mode} data-pane-dragging={draggingPaneId || floatingLayout.draggingSessionId ? "true" : undefined}>
    {terminals.map((terminal) => {
      const rect = geometry.panes.get(terminal.id);
      const isFloating = !focusedTerminalId && floatingLayout.mode === "floating" && visibleTerminalIds.includes(terminal.id);
      const isSingleTerminal = focusedTerminalId === terminal.id || (!layout && floatingLayout.mode === "tiled" && visibleTerminalIds.length === 1 && visibleTerminalIds[0] === terminal.id);
      const hasPaneHeader = Boolean(rect && (isFloating || floatingLayout.mode === "tiled"));
      const style: CSSProperties = rect
        ? { left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%` }
        : { display: "none" };
      return <div
        key={terminal.id}
        className={`terminal-pane-frame ${rect && layout ? "layout-pane" : ""} ${isSingleTerminal ? "single-terminal-pane" : ""} ${isFloating ? "floating-terminal-window" : ""} ${!isFloating && floatingLayout.mode === "tiled" ? "tiled-pane" : ""}`}
        style={style}
        ref={(element) => {
          if (element) paneRefs.current.set(terminal.id, element);
          else paneRefs.current.delete(terminal.id);
        }}
        data-terminal-id={terminal.id}
        data-active={terminal.id === activeTerminalId ? "true" : undefined}
        onContextMenu={(event) => openPaneMenu(terminal, event)}
        data-drag-over={dropTargetPaneId === terminal.id ? "true" : undefined}
        data-drag-source={draggingPaneId === terminal.id ? "true" : undefined}
        data-dragging={floatingLayout.draggingSessionId === terminal.id ? "true" : undefined}
        data-resizing={floatingLayout.resizingSessionId === terminal.id ? "true" : undefined}
      >
      {isFloating && (["left", "right", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"] as const).map((direction) => <div
          key={direction}
        className={`floating-terminal-resize-handle ${direction.includes("-") ? "corner" : "edge"} ${direction}`}
          role="separator"
          tabIndex={0}
        aria-orientation={direction === "left" || direction === "right" ? "vertical" : direction === "top" || direction === "bottom" ? "horizontal" : undefined}
          aria-label={`Resize ${terminal.name} ${direction}`}
          aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
          title="Drag to resize · Alt+Shift+Arrow to adjust while focused"
          onFocus={() => onFocus(terminal.id)}
          onKeyDown={(event) => {
            if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
            if (floatingLayout.nudgeResize(terminal.id, direction, event.key)) {
              event.preventDefault();
              event.stopPropagation();
              onFocus(terminal.id);
            }
          }}
          onPointerDown={(event) => { onFocus(terminal.id); floatingLayout.startResize(terminal.id, direction, event); }}
          onPointerMove={(event) => floatingLayout.moveResize(terminal.id, event)}
          onPointerUp={(event) => floatingLayout.endResize(terminal.id, event)}
          onPointerCancel={(event) => floatingLayout.cancelResize(terminal.id, event)}
        />)}
        <div className="pane-box">
        {hasPaneHeader && <header
          className={`terminal-pane-header ${isSingleTerminal ? "single-terminal-pane-header" : ""}`}
          onPointerDown={isFloating ? (event) => {
            if (event.button !== 0) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle), .floating-terminal-resize-handle")) return;
            onFocus(terminal.id);
            floatingLayout.startDrag(terminal.id, event);
          } : undefined}
          onPointerMove={isFloating ? (event) => floatingLayout.moveDrag(terminal.id, event) : undefined}
          onPointerUp={isFloating ? (event) => floatingLayout.endDrag(terminal.id, event) : undefined}
          onPointerCancel={isFloating ? (event) => floatingLayout.cancelDrag(terminal.id, event) : undefined}
          onMouseDown={(event) => {
            if (!isFloating || visibleTerminalIds.length <= 1 || event.button !== 1) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle)")) return;
            event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (!isFloating || visibleTerminalIds.length <= 1 || event.button !== 1) return;
            if (event.target instanceof Element && event.target.closest(".pane-rename, .pane-close, input, textarea, [contenteditable=true], button:not(.pane-drag-handle)")) return;
            event.preventDefault();
            event.stopPropagation();
            onClose(terminal.id);
          }}
        >
          {((layout && !focusedTerminalId) || isFloating) && <button
            className={`pane-drag-handle ${isFloating ? "floating-terminal-window-handle" : ""}`}
            type="button"
            aria-label={isFloating ? `Move ${terminal.name} around the free terminal canvas` : `Drag ${terminal.name} to swap pane positions`}
            title={isFloating ? "Drag this terminal freely; drop near an edge to return to the split layout" : "Drag onto another pane to swap positions"}
            onMouseDown={() => onFocus(terminal.id)}
            onPointerDown={(event) => {
              if (isFloating) {
                if (event.button !== 0) return;
                onFocus(terminal.id);
                return;
              }
              if (event.button !== 0 || !layout) return;
              event.preventDefault();
              onFocus(terminal.id);
              paneDragRef.current = { sourceId: terminal.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (isFloating) return;
              const drag = paneDragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              if (!drag.started && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
              drag.started = true;
              setDraggingPaneId(drag.sourceId);
              setDropTargetPaneId(findPaneAtPoint(event.clientX, event.clientY, drag.sourceId));
            }}
            onPointerUp={(event) => { if (!isFloating) finishPaneDrag(event); }}
            onPointerCancel={(event) => {
              if (isFloating) return;
              if (paneDragRef.current?.pointerId !== event.pointerId) return;
              paneDragRef.current = null;
              setDraggingPaneId(null);
              setDropTargetPaneId(null);
            }}
          >⠿</button>}
          <span className={`pane-dot${terminal.id === activeTerminalId ? " on" : ""}`} aria-hidden="true" />
          {editingTerminalId === terminal.id ? <PaneRenameInput terminalName={terminal.name} value={terminalNameDraft} inputRef={nameInputRef} onChange={onChangeRenameDraft} onSave={onSaveRename} onCancel={onCancelRename} />
            : <span className="terminal-pane-title" title={terminal.name} onDoubleClick={() => onBeginRename(terminal)}>{terminal.name}</span>}
          {terminal.workingDirectory && <span className="pane-cwd" title={terminal.workingDirectory}>{terminal.workingDirectory.split(/[\\/]/).filter(Boolean).pop()}</span>}
          <span className="pane-spacer" />
          {focusedTerminalId === terminal.id && <button className="pane-icon-button pane-show-all" type="button" aria-label="Show all terminals" title="Show all terminals" onClick={onShowAll}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg></button>}
          <TerminalPaneMenu terminalName={terminal.name} moveTargets={groups.filter((group) => group.id !== activeGroupId).map((group) => ({ id: group.id, name: group.name }))} onRename={() => onBeginRename(terminal)} onMove={(groupId) => onMoveToGroup(terminal.id, groupId)} onSplit={() => onSplit(terminal.id)} onClose={() => onClose(terminal.id)} />
          <button className="pane-icon-button pane-close" type="button" aria-label={"Close " + terminal.name} title="Close terminal" onClick={() => onClose(terminal.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </header>}
        <div className="terminal-pane-body">
          <Suspense key={terminal.id} fallback={<div className="terminal-placeholder">Loading terminal…</div>}>
            <TerminalPane sessionId={terminal.id} shell={terminal.shell} profileId={terminal.profileId} workingDirectory={terminal.workingDirectory} active={terminal.id === activeTerminalId} visible={Boolean(rect)} onLinkHint={onLinkHint} onFocus={onFocus} onExit={onExit} />
          </Suspense>
        </div>
        </div>
      </div>;
    })}
    {!focusedTerminalId && floatingLayout.mode === "floating" && <FloatingTerminalDockGuides activeEdge={floatingLayout.dockTarget} />}
    {floatingLayout.mode === "tiled" && geometry.dividers.map((divider) => <LayoutDivider key={divider.id} divider={divider} surfaceRef={surfaceRef} onResize={onResize} />)}
  </div>
  </div>;
}

function LayoutDivider({ divider, surfaceRef, onResize }: { divider: LayoutDividerInfo; surfaceRef: React.RefObject<HTMLDivElement | null>; onResize: (splitId: string, ratio: number) => void }) {
  const style: CSSProperties = divider.direction === "horizontal"
    ? { left: `calc(${divider.rect.x + divider.rect.width * divider.ratio}% - 3px)`, top: `${divider.rect.y}%`, width: 6, height: `${divider.rect.height}%` }
    : { left: `${divider.rect.x}%`, top: `calc(${divider.rect.y + divider.rect.height * divider.ratio}% - 3px)`, width: `${divider.rect.width}%`, height: 6 };

  const updateRatio = (event: React.PointerEvent<HTMLDivElement>) => {
    const surface = surfaceRef.current;
    if (!surface || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = surface.getBoundingClientRect();
    const ratio = divider.direction === "horizontal"
      ? ((event.clientX - bounds.left) / bounds.width * 100 - divider.rect.x) / divider.rect.width
      : ((event.clientY - bounds.top) / bounds.height * 100 - divider.rect.y) / divider.rect.height;
    onResize(divider.id, Math.max(0.15, Math.min(0.85, ratio)));
  };

  return <div
    className={`layout-divider ${divider.direction}`}
    style={style}
    role="separator"
    aria-orientation={divider.direction === "horizontal" ? "vertical" : "horizontal"}
    aria-label="Resize terminal panes"
    onPointerDown={(event) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      updateRatio(event);
    }}
    onPointerMove={updateRatio}
    onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
    onPointerCancel={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
  />;
}
