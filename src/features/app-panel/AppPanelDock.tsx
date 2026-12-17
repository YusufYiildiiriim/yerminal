import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, MutableRefObject, PointerEvent as ReactPointerEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { nameOf, splitApps, type AppInfo } from "./apps";
import { isDockRectUsable, toDeviceRect, toDockRect, type DockRect } from "./dockRect";
import { clampDockWidth, readDockPrefs, writeDockPrefs } from "./dockPrefs";
import { SnapshotView } from "./SnapshotView";
import { effectivePlacement, placementForOption, type AppPlacement, type Box, type PlacementOptionId, type TerminalLayoutKind } from "./appPlacement";
import { AppIconPicker } from "./AppIconPicker";
import { AppContextMenu } from "./AppContextMenu";
import { AppLauncherView } from "./AppLauncherView";
import { AppStageSlot } from "./AppStageSlot";
import { AppDropGuide } from "./AppDropGuide";
import { useTabDrag } from "./useTabDrag";
import { useHostedWindow } from "./useHostedWindow";
import { prepareOverlayHide, useHostLent } from "./hostCommands";
import { useAppCatalog } from "./useAppCatalog";
import { AppNameForm } from "./AppNameForm";
import { AddWithAiDialog } from "./AddWithAiDialog";
import { useRealAppIcons } from "./realAppIcons";
import { claimHosted, rememberActive, scopePanel, trackHosted, type PanelState } from "./workspaceApps";
import type { AppScope } from "./useWorkspaceApps";

const PANEL_PLACEMENT: AppPlacement = { mode: "panel" };
const NO_ICONS: Record<string, string> = {};
const FALLBACK_STAGE: Box = { x: 0, y: 0, width: 1000, height: 600 };
const PICKER_WIDTH = 168;
const EMPTY_STATE: PanelState = { apps: [], active: null };
const STATE_EVENT = "app-panel-state";
const KEY_STEP = 16;

export interface AppDragHandle {
  begin: (id: string, event: { clientX: number; clientY: number; button: number }) => void;
  consumeSuppressClick: () => boolean;
}

export interface OpenAppEntry {
  id: string;
  name: string;
  realIcon?: string | null;
}

/**
 * Right dock. The hosted app window is placed over `.app-panel-content` only.
 * While an app is shown, the header is hidden so the app takes the full height;
 * per-app controls (mode, placement, icon, close) live in the right-rail context menu.
 */
export function AppPanelDock({
  open,
  onClose: _onClose,
  onOpen,
  browse = false,
  onBrowseChange,
  placement = PANEL_PLACEMENT,
  layout = "tiled",
  stageHost = null,
  onPlacementChange,
  onHostedChange,
  onAppsChange,
  activateRequest = null,
  contextMenuRequest = null,
  dragRef,
  appIcons = NO_ICONS,
  onAppIconChange,
  scope = null,
}: {
  open: boolean;
  onClose: () => void;
  onOpen?: () => void;
  browse?: boolean;
  onBrowseChange?: (next: boolean) => void;
  placement?: AppPlacement;
  layout?: TerminalLayoutKind;
  stageHost?: HTMLElement | null;
  onPlacementChange?: (placement: AppPlacement) => void;
  onHostedChange?: (hosted: boolean) => void;
  onAppsChange?: (apps: OpenAppEntry[], active: string | null) => void;
  activateRequest?: { id: string; seq: number } | null;
  contextMenuRequest?: { id: string; top: number; left: number; seq: number } | null;
  dragRef?: MutableRefObject<AppDragHandle | null>;
  appIcons?: Record<string, string>;
  onAppIconChange?: (id: string, iconId: string | null) => void;
  scope?: AppScope | null;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const stageContentRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => readDockPrefs().width);
  const [backend, setState] = useState<PanelState>(EMPTY_STATE);
  const [synced, setSynced] = useState(false);
  const { state, parked } = scope ? scopePanel(backend, scope.entry) : { state: backend, parked: false };
  const [aiOpen, setAiOpen] = useState(false);
  const [opening, setOpening] = useState<{ name: string } | null>(null);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  const [picker, setPicker] = useState<{ id: string; top: number; left: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const realIcons = useRealAppIcons(state.apps);

  const {
    apps, seenNames, editor, setEditor, draft, setDraft, draftArgs, setDraftArgs,
    confirming, setConfirming, picking, addApp, startEdit, startRemove, submitName, removeApp,
  } = useAppCatalog({ browse, opening: Boolean(opening), scope, setMessage });

  const effective = effectivePlacement(placement, layout);
  const inStage = effective.mode !== "panel" && stageHost !== null && state.active !== null;
  const launcher = browse || (state.apps.length === 0 && !opening);
  const lent = useHostLent();
  const visibleHere = (open || inStage) && !lent;

  const hostElement = useCallback((): HTMLElement | null => (inStage ? stageContentRef.current : contentRef.current), [inStage]);

  const currentRect = useCallback((): DockRect | null => {
    const element = hostElement();
    if (!element) return null;
    const rect = toDockRect(element.getBoundingClientRect());
    return isDockRectUsable(rect) ? toDeviceRect(rect, window.devicePixelRatio) : null;
  }, [hostElement]);

  const fallbackClosedRect = (): DockRect => ({
    x: 0,
    y: 0,
    width: Math.max(1, Math.round(width * window.devicePixelRatio)),
    height: Math.max(1, Math.round(window.innerHeight * window.devicePixelRatio)),
  });

  const { tabDrag, dropZone, beginTabPress, suppressTabClick } = useTabDrag({ stageHost, onPlacementChange });
  const placementKey = JSON.stringify(effective);
  const stageElement = useCallback((): HTMLElement | null => (inStage ? stageHost : null), [inStage, stageHost]);
  const { covered, snapshot, placeHook } = useHostedWindow({ visibleHere, parked, inStage, tabDrag, selection: launcher && state.active !== null, width, placementKey, hostElement, stageElement, currentRect });

  useEffect(() => {
    if (!dragRef) return;
    dragRef.current = {
      begin: (id, event) => beginTabPress(event, Boolean(stageHost) && state.active === id),
      consumeSuppressClick: () => {
        if (!suppressTabClick.current) return false;
        suppressTabClick.current = false;
        return true;
      },
    };
    return () => { dragRef.current = null; };
  }, [dragRef, beginTabPress, stageHost, state.active, suppressTabClick]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<PanelState>("app_panel_state")
      .then((next) => { if (!cancelled && next) { setState(next); setSynced(true); } })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [lent]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    listen<PanelState>(STATE_EVENT, (event) => { if (!cancelled && event.payload) { setState(event.payload); setSynced(true); } })
      .then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; })
      .catch(() => undefined);
    return () => { cancelled = true; stop?.(); };
  }, []);

  useEffect(() => {
    onHostedChange?.(state.active !== null);
  }, [state.active, onHostedChange]);

  const run = async (command: string, args: Record<string, unknown>, busy?: { name: string }) => {
    setMessage("");
    setOpening(busy ?? null);
    try {
      setState(await invoke<PanelState>(command, args));
      setSynced(true);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setOpening(null);
    }
  };

  const launching = useRef<string | null>(null);

  const launch = (appId: string, name?: string) => {
    onBrowseChange?.(false);
    if (opening) return;
    const rect = currentRect();
    if (!rect) return;
    if (scope) {
      launching.current = appId;
      scope.update((map) => claimHosted(map, scope.workspaceId, [appId]));
    }
    const done = () => { if (launching.current === appId) launching.current = null; };
    if (backend.apps.includes(appId)) {
      void run("app_panel_activate", { id: appId, rect }, name ? { name } : undefined).finally(done);
      return;
    }
    void run("app_panel_open", { id: appId, rect }, name ? { name } : undefined).finally(done);
  };

  const activate = (id: string): boolean => {
    const rect = currentRect();
    if (!rect) return false;
    void run("app_panel_activate", { id, rect });
    return true;
  };

  const liveKey = backend.apps.join("\n");
  useEffect(() => {
    if (!scope || !synced) return;
    const live = liveKey === "" ? [] : liveKey.split("\n");
    const pending = launching.current ? [launching.current] : [];
    scope.update((map) => trackHosted(map, scope.workspaceId, live, pending));
  }, [scope, synced, liveKey]);

  useEffect(() => {
    if (scope && !parked && state.active !== scope.entry.active) {
      const active = state.active;
      scope.update((map) => rememberActive(map, scope.workspaceId, active));
    }
  }, [scope, parked, state.active]);

  const bringing = useRef<string | null>(null);
  const bringForward = useRef(activate);
  bringForward.current = activate;
  const shownId = scope && parked && visibleHere && !opening ? state.active : null;
  const bringKey = shownId !== null && scope ? `${scope.workspaceId}:${shownId}` : null;
  useEffect(() => {
    if (bringKey === null || shownId === null) {
      bringing.current = null;
      return;
    }
    if (bringing.current === bringKey) return;
    if (bringForward.current(shownId)) bringing.current = bringKey;
  }, [bringKey, shownId]);

  // `scopePanel` builds a new `state.apps` array on every render, so the report depends on its
  // content: depending on the array itself re-reported on every render, and a parent that stores
  // the list (App does) rendered again, a render loop that kept one core busy.
  const openAppsKey = state.apps.join("\n");
  const openAppIds = useRef(state.apps);
  openAppIds.current = state.apps;
  useEffect(() => {
    onAppsChange?.(
      openAppIds.current.map((id) => ({ id, name: nameOf(id, apps, seenNames.current), realIcon: realIcons[id] ?? null })),
      state.active,
    );
  }, [openAppsKey, state.active, apps, realIcons, onAppsChange]);

  const lastActivateSeq = useRef<number | null>(null);
  const activateRef = useRef(activate);
  activateRef.current = activate;
  useEffect(() => {
    if (!activateRequest || !open) return;
    if (lastActivateSeq.current === activateRequest.seq) return;
    lastActivateSeq.current = activateRequest.seq;
    activateRef.current(activateRequest.id);
  }, [activateRequest, open]);

  const lastContextMenuSeq = useRef<number | null>(null);
  const contextHoldRef = useRef<(() => void) | null>(null);
  const contextOpenTokenRef = useRef(0);
  const releaseContextHold = useCallback(() => { contextHoldRef.current?.(); contextHoldRef.current = null; }, []);
  const closeContextMenu = useCallback(() => { contextOpenTokenRef.current += 1; setContextMenu(null); releaseContextHold(); }, [releaseContextHold]);

  useEffect(() => () => { contextOpenTokenRef.current += 1; releaseContextHold(); }, [releaseContextHold]);

  useEffect(() => {
    if (!contextMenuRequest || lastContextMenuSeq.current === contextMenuRequest.seq) return;
    if (!state.apps.includes(contextMenuRequest.id)) return;
    lastContextMenuSeq.current = contextMenuRequest.seq;
    const token = ++contextOpenTokenRef.current;
    const req = contextMenuRequest;
    setPicker(null);
    void prepareOverlayHide().then((release) => {
      if (contextOpenTokenRef.current !== token) { release(); return; }
      releaseContextHold();
      contextHoldRef.current = release;
      setContextMenu({ id: req.id, top: req.top, left: req.left });
    });
  }, [contextMenuRequest, state.apps, releaseContextHold]);

  useEffect(() => {
    if (contextMenu && !state.apps.includes(contextMenu.id)) closeContextMenu();
  }, [contextMenu, state.apps, closeContextMenu]);

  const toggleMode = (id: string, free: boolean) => {
    const rect = currentRect() ?? (!open ? fallbackClosedRect() : null);
    if (rect) void run("app_panel_set_mode", { id, free: !free, rect });
  };

  const closeApp = (id: string) => {
    const rect = currentRect() ?? (!open ? fallbackClosedRect() : null);
    if (rect) void run("app_panel_close", { id, rect });
  };

  const stageBox = (): Box => {
    if (!stageHost) return FALLBACK_STAGE;
    const rect = stageHost.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  };

  const changePlacement = (next: AppPlacement) => {
    if (next.mode === "panel" && !open && onOpen) onOpen();
    onPlacementChange?.(next);
  };

  const choosePlacement = (id: PlacementOptionId) => {
    changePlacement(placementForOption(id, stageBox(), placement));
  };

  const openIconPicker = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (!onAppIconChange) return;
    const id = event.currentTarget.dataset.appId ?? "";
    if (!id) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const left = Math.max(0, Math.min(rect.left, window.innerWidth - PICKER_WIDTH));
    setPicker({ id, top: rect.top, left });
  };

  const onTabPointerDown = (id: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    beginTabPress(event, Boolean(stageHost) && state.active === id);
  };

  const commitWidth = (next: number) => {
    const clamped = clampDockWidth(next, window.innerWidth);
    setWidth(clamped);
    return clamped;
  };

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    writeDockPrefs({ width: commitWidth(width + (event.key === "ArrowLeft" ? KEY_STEP : -KEY_STEP)) });
  };

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  };

  const onHandlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging) commitWidth(window.innerWidth - event.clientX);
  };

  const onHandlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    writeDockPrefs({ width: clampDockWidth(window.innerWidth - event.clientX, window.innerWidth) });
  };

  const { ready, own } = splitApps(apps);
  const needle = query.trim().toLowerCase();
  const matches = (app: AppInfo) => needle === "" || app.name.toLowerCase().includes(needle);
  const shownReady = ready.filter(matches);
  const listed = scope?.entry.own ?? null;
  const shownOwn = own.filter((app) => listed === null || listed.includes(app.id)).filter(matches);
  const openApps = state.apps.map((id) => ({ id, name: nameOf(id, apps, seenNames.current) }));
  const activeId = state.active;
  const headerless = !launcher && activeId !== null;

  const stageNode = inStage && stageHost && state.active !== null
    ? createPortal(
      <AppStageSlot
        placement={effective}
        title={nameOf(state.active, apps, seenNames.current)}
        layout={layout}
        contentRef={stageContentRef}
        stageHost={stageHost}
        onChange={changePlacement}
        onGeometry={() => placeHook.current?.()}
      >
        {covered && state.apps.length > 0 && (snapshot
          ? <SnapshotView image={snapshot} />
          : <p className="app-panel-hidden-note">Hidden while a dialog is open</p>)}
      </AppStageSlot>,
      stageHost,
    )
    : null;
  const guideNode = tabDrag && stageHost ? createPortal(<AppDropGuide zone={dropZone} />, stageHost) : null;

  return (
    <>
    {open && <aside className="app-panel" data-app-panel data-dragging={dragging ? "true" : "false"} aria-label="App panel" style={{ flexBasis: width, width }}>
      <div
        className="app-panel-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize app panel"
        aria-valuenow={width}
        tabIndex={0}
        onKeyDown={onHandleKeyDown}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
      />
      {!headerless && (
        <header className="app-panel-header">
          <div className="app-panel-title">
            <h2>Apps</h2>
            {opening && <span className="app-panel-opening">Opening {opening.name}…</span>}
          </div>
        </header>
      )}
      {editor && (
        <AppNameForm
          title={editor.mode === "edit" ? "Edit app" : "Add app"}
          exeName={editor.mode === "edit" ? editor.exeName : ""}
          draft={draft}
          draftArgs={draftArgs}
          onDraft={setDraft}
          onDraftArgs={setDraftArgs}
          onSubmit={(event) => void submitName(event)}
          onCancel={() => setEditor(null)}
        />
      )}
      {confirming && (
        <div className="app-panel-confirm" role="group" aria-label="Remove app">
          <span>Remove {confirming.name} from the list? A window that is open stays open.</span>
          <button className="app-panel-name-button" type="button" onClick={() => void removeApp()}>Remove</button>
          <button className="app-panel-name-button" type="button" onClick={() => setConfirming(null)}>Keep</button>
        </div>
      )}
      {message && <p className="app-panel-message" role="status">{message}</p>}
      <div
        ref={contentRef}
        className="app-panel-content"
        aria-label="App content"
        data-empty={launcher ? "true" : "false"}
        data-headerless={headerless ? "true" : "false"}
        data-active-app={activeId ?? undefined}
      >
        {(inStage || lent) && !launcher && state.apps.length > 0 && <p className="app-panel-hidden-note">{lent ? "Shown in the design area" : "Shown in the stage"}</p>}
        {!inStage && !lent && covered && !launcher && state.apps.length > 0 && (snapshot
          ? <SnapshotView image={snapshot} />
          : <p className="app-panel-hidden-note">Hidden while a dialog is open</p>)}
        {launcher && (
          <AppLauncherView
            query={query}
            onQueryChange={setQuery}
            openApps={openApps}
            activeId={activeId}
            shownReady={shownReady}
            shownOwn={shownOwn}
            appIcons={appIcons}
            realIcons={realIcons}
            picking={picking}
            onLaunch={launch}
            onTabPointerDown={onTabPointerDown}
            onOpenIconPicker={openIconPicker}
            onStartEdit={startEdit}
            onStartRemove={startRemove}
            onOpenAi={() => setAiOpen(true)}
            onAddApp={() => void addApp()}
          />
        )}
      </div>
    </aside>}
    {contextMenu && (
      <AppContextMenu
        appName={nameOf(contextMenu.id, apps, seenNames.current)}
        free={(state.free ?? []).includes(contextMenu.id)}
        layout={layout}
        placement={effective}
        anchor={contextMenu}
        onToggleMode={() => toggleMode(contextMenu.id, (state.free ?? []).includes(contextMenu.id))}
        onChoosePlacement={choosePlacement}
        onChangeIcon={onAppIconChange ? () => {
          const left = Math.max(0, Math.min(contextMenu.left, window.innerWidth - PICKER_WIDTH));
          closeContextMenu();
          setPicker({ id: contextMenu.id, top: contextMenu.top, left });
        } : undefined}
        onCloseApp={() => closeApp(contextMenu.id)}
        onClose={closeContextMenu}
      />
    )}
    {picker && onAppIconChange && <AppIconPicker
      app={{ id: picker.id, name: nameOf(picker.id, apps, seenNames.current), icon: appIcons[picker.id] ?? null, realIcon: realIcons[picker.id] ?? null }}
      anchor={picker}
      onClose={() => setPicker(null)}
      onPick={(iconId) => { onAppIconChange(picker.id, iconId); setPicker(null); }}
    />}
    {aiOpen && <AddWithAiDialog onClose={() => setAiOpen(false)} />}
    {stageNode}
    {guideNode}
    </>
  );
}
