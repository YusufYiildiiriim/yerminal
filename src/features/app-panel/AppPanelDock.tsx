import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { READY_MADE_APPS, nameOf, splitApps, type AppInfo } from "./apps";
import { isDockRectUsable, toDeviceRect, toDockRect, type DockRect } from "./dockRect";
import { clampDockWidth, readDockPrefs, writeDockPrefs } from "./dockPrefs";
import { SnapshotView } from "./SnapshotView";
import {
  effectivePlacement,
  placementForOption,
  type AppPlacement,
  type Box,
  type PlacementOptionId,
  type TerminalLayoutKind,
} from "./appPlacement";
import { AppPlacementMenu } from "./AppPlacementMenu";
import { AppIconPicker, AppMarkGlyph } from "./AppIconPicker";
import { AppStageSlot } from "./AppStageSlot";
import { AppDropGuide } from "./AppDropGuide";
import { useTabDrag } from "./useTabDrag";
import { useHostedWindow } from "./useHostedWindow";
import { DesignLayer } from "../design/DesignLayer";
import { useDesign } from "../design/useDesign";
import { AppNameForm } from "./AppNameForm";
import { AddWithAiDialog } from "./AddWithAiDialog";
import { isWindowsPlatform } from "./platform";
import { resolveAppMark } from "./appIcons";
import { useRealAppIcons } from "./realAppIcons";
import { addOwnApps, adoptUnlistedApps, claimHosted, copyOwnApps, rememberActive, removeOwnApp, scopePanel, trackHosted, type PanelState } from "./workspaceApps";
import type { AppScope } from "./useWorkspaceApps";

const PANEL_PLACEMENT: AppPlacement = { mode: "panel" };
const NO_ICONS: Record<string, string> = {};
/** Stage size used for a menu choice when the stage is not in the DOM (never drawn then). */
const FALLBACK_STAGE: Box = { x: 0, y: 0, width: 1000, height: 600 };
/** Width of the icon picker (see `.app-icon-picker`), kept inside the window when it opens. */
const PICKER_WIDTH = 168;

const EMPTY_STATE: PanelState = { apps: [], active: null };
/** Ids of the user's own (saved) apps in a list. */
const ownIds = (list: readonly AppInfo[]) => list.filter((app) => app.kind === "custom" || app.kind === "web").map((app) => app.id);
/** Sent by the backend when a hosted window went away on its own (see `STATE_EVENT`). */
const STATE_EVENT = "app-panel-state";
const KEY_STEP = 16;
/** What the form is doing: naming a file the backend just picked, or editing a saved app (the file stays read-only). */
type Editor = { mode: "add" } | { mode: "edit"; id: string; exeName: string };

/** The badge of an app (two letters, own tint) is drawn by CSS from these, so the button text stays the plain name. */
const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

/**
 * Right dock. The hosted app window (the user's own browser, default profile) is placed
 * over `.app-panel-content` only; the header row (shown app, add, collapse) and menus sit above it.
 */
export function AppPanelDock({ open, onClose: _onClose, onOpen, browse = false, onBrowseChange, placement = PANEL_PLACEMENT, layout = "tiled", stageHost = null, onPlacementChange, onHostedChange, onAppsChange, activateRequest = null, appIcons = NO_ICONS, onAppIconChange, scope = null }: {
  open: boolean;
  onClose: () => void;
  /** Opens the dock when the app moves back to the panel while the dock is closed. */
  onOpen?: () => void;
  /** The app selection is drawn over the content (the rail's Apps button toggles it); launching an app closes it. */
  browse?: boolean;
  onBrowseChange?: (next: boolean) => void;
  /** Where the hosted app is wanted; the panel when the stage is not there (see `stageHost`). */
  placement?: AppPlacement;
  layout?: TerminalLayoutKind;
  /** The center stage element; the app is shown in it for the split, full and free placements. */
  stageHost?: HTMLElement | null;
  onPlacementChange?: (placement: AppPlacement) => void;
  onHostedChange?: (hosted: boolean) => void;
  /** Open apps (id and display name) and the active one, for the right rail. */
  onAppsChange?: (apps: { id: string; name: string }[], active: string | null) => void;
  /** A rail click asking to show an app; `seq` makes repeated clicks on one app count. */
  activateRequest?: { id: string; seq: number } | null;
  /** Icon chosen per app id (right-click its row in the selection or its header title); the header shows it above the app (initials without one). */
  appIcons?: Record<string, string>;
  /** Stores the icon choice of one app (right-click its row in the selection or its header title). */
  onAppIconChange?: (id: string, iconId: string | null) => void;
  /**
   * Apps per workspace (issue #137): the active workspace's share of the hosted apps and its own app
   * list. Without it the panel shows every hosted app and the whole list (the global behaviour).
   */
  scope?: AppScope | null;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const stageContentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => readDockPrefs().width);
  /** Every hosted app as the backend reports it; `state` is the share this panel shows. */
  const [backend, setState] = useState<PanelState>(EMPTY_STATE);
  /** The backend answered once: before that an empty state does not mean the windows are gone. */
  const [synced, setSynced] = useState(false);
  const { state, parked } = scope ? scopePanel(backend, scope.entry) : { state: backend, parked: false };
  const [apps, setApps] = useState<AppInfo[]>([...READY_MADE_APPS]);
  /** The saved apps came from the backend (until then only the ready-made ones are known). */
  const [listLoaded, setListLoaded] = useState(false);
  /** Counts the lists the backend sent; each new one is checked once for saved apps no workspace lists. */
  const [listVersion, setListVersion] = useState(0);
  const adoptedVersion = useRef(0);
  const seenNames = useRef(new Map<string, string>());
  const [editor, setEditor] = useState<Editor | null>(null);
  /** The button that opened the dialog; focus returns to it when the dialog closes. */
  const editTrigger = useRef<HTMLElement | null>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editor) { wasEditing.current = true; return; }
    if (!wasEditing.current) return;
    wasEditing.current = false;
    const trigger = editTrigger.current;
    editTrigger.current = null;
    if (trigger?.isConnected) trigger.focus();
  }, [editor]);
  const [draft, setDraft] = useState("");
  const [draftArgs, setDraftArgs] = useState("");
  const [confirming, setConfirming] = useState<AppInfo | null>(null);
  const [picking, setPicking] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [opening, setOpening] = useState<{ name: string } | null>(null);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  /** The icon picker opened from an app row or the header title (right-click); anchored near it. */
  const [picker, setPicker] = useState<{ id: string; top: number; left: number } | null>(null);
  /** The open apps' own icons, shown when no icon was chosen for them. */
  const realIcons = useRealAppIcons(state.apps);
  /** Focus goes to the hosted app's tab once the app is back in the panel (the slot that had focus is gone). */
  const pendingTabFocus = useRef(false);

  // The hosted window is shown in the stage when the placement asks for it and the stage is there.
  const effective = effectivePlacement(placement, layout);
  const inStage = effective.mode !== "panel" && stageHost !== null && state.active !== null;
  /** The selection view (search, app lists) stands in for the content: it is the launcher when nothing is open. */
  const launcher = browse || (state.apps.length === 0 && !opening);
  /** Dialogs, menus and a tab drag cover the window: it is hidden and a still frame stands in. */
  const visibleHere = open || inStage;

  const hostElement = useCallback((): HTMLElement | null => (inStage ? stageContentRef.current : contentRef.current), [inStage]);

  const currentRect = useCallback((): DockRect | null => {
    const element = hostElement();
    if (!element) return null;
    const rect = toDockRect(element.getBoundingClientRect());
    return isDockRectUsable(rect) ? toDeviceRect(rect, window.devicePixelRatio) : null;
  }, [hostElement]);

  const design = useDesign();
  const { tabDrag, dropZone, beginTabPress, suppressTabClick } = useTabDrag({ stageHost, onPlacementChange });
  const placementKey = JSON.stringify(effective);
  const stageElement = useCallback((): HTMLElement | null => (inStage ? stageHost : null), [inStage, stageHost]);
  const { covered, snapshot, placeHook } = useHostedWindow({ visibleHere, parked, inStage, tabDrag, selection: launcher && state.active !== null, design: design.active && !launcher, width, placementKey, hostElement, stageElement, currentRect });

  // Windows already hosted (for example after a webview reload) come back as tabs.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<PanelState>("app_panel_state")
      .then((next) => { if (!cancelled && next) { setState(next); setSynced(true); } })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // A hosted window closed from its own caption (or whose program ended) loses its tab.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    listen<PanelState>(STATE_EVENT, (event) => { if (!cancelled && event.payload) { setState(event.payload); setSynced(true); } })
      .then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; })
      .catch(() => undefined);
    return () => { cancelled = true; stop?.(); };
  }, []);

  const appsRef = useRef<AppInfo[]>(apps);
  appsRef.current = apps;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const listLoadedRef = useRef(listLoaded);
  listLoadedRef.current = listLoaded;

  const applyList = useCallback((list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const app of list as AppInfo[]) seenNames.current.set(app.id, app.name);
    setApps(list as AppInfo[]);
    setListLoaded(true);
    setListVersion((version) => version + 1);
  }, []);

  // The app list (ready-made and saved apps) is kept by the backend; the page never sees a path.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list")
      .then((list) => { if (!cancelled) applyList(list); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [applyList]);

  // Opening the app selection reads the list again, so a change whose event the page missed still shows.
  useEffect(() => {
    if (!isTauri() || !browse) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list")
      .then((list) => { if (!cancelled) applyList(list); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [browse, applyList]);

  // An app added through the MCP bridge arrives as the full list.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    listen<AppInfo[]>("app-panel-apps-changed", (event) => {
      if (cancelled) return;
      const list = event.payload;
      const previous = ownIds(appsRef.current);
      // Before the first list the previous one is unknown; the check for unlisted apps covers that case.
      const known = listLoadedRef.current;
      applyList(list);
      // An app added from outside is listed in the workspace the user is in; its own-app list would hide it.
      const live = scopeRef.current;
      if (live && known && Array.isArray(list)) {
        const added = ownIds(list).filter((id) => !previous.includes(id));
        if (added.length > 0) live.update((map) => addOwnApps(map, live.workspaceId, added, previous));
      }
    })
      .then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; })
      .catch(() => undefined);
    return () => { cancelled = true; stop?.(); };
  }, [applyList]);

  // The app's header (tab) and the hosted window follow the stage: the menu's onHosted reports what is hosted.
  useEffect(() => {
    onHostedChange?.(state.active !== null);
  }, [state.active, onHostedChange]);

  // Focus follows the app back to the panel: once its header title is in the DOM it takes focus.
  useEffect(() => {
    if (!pendingTabFocus.current || effective.mode !== "panel") return;
    const title = titleRef.current?.querySelector<HTMLButtonElement>(".app-panel-current-select");
    if (title) {
      title.focus();
      pendingTabFocus.current = false;
    }
  });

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

  /** The app a launch claimed for this workspace while its window is not hosted yet. */
  const launching = useRef<string | null>(null);

  /** Launches (or brings forward) one app by id and returns from the selection to the shown app. */
  const launch = (appId: string, name?: string) => {
    // A launch or activation returns from the selection to the shown app.
    onBrowseChange?.(false);
    // One launch at a time (a second would see the first one's new window), and an app that is
    // already open is brought forward instead of started again.
    if (opening) return;
    const rect = currentRect();
    if (!rect) return;
    // The app belongs to the workspace it is launched in; a window another workspace had moves here.
    if (scope) {
      launching.current = appId;
      scope.update((map) => claimHosted(map, scope.workspaceId, [appId]));
    }
    const done = () => { if (launching.current === appId) launching.current = null; };
    if (backend.apps.includes(appId)) {
      void run("app_panel_activate", { id: appId, rect }, name ? { name } : undefined).finally(done);
      return;
    }
    // The backend knows what an id launches; the page sends the id and the dock box only.
    void run("app_panel_open", { id: appId, rect }, name ? { name } : undefined).finally(done);
  };

  /** The native file picker is opened by the backend; the page only gets a suggested name back. */
  const addApp = async () => {
    if (opening || picking) return;
    editTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMessage("");
    setConfirming(null);
    setPicking(true);
    try {
      const picked = await invoke<{ default_name: string } | null>("app_panel_app_pick");
      if (picked) {
        setDraft(picked.default_name ?? "");
        setDraftArgs("");
        setEditor({ mode: "add" });
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setPicking(false);
    }
  };

  const startEdit = (app: AppInfo, trigger: HTMLElement) => {
    editTrigger.current = trigger;
    setMessage("");
    setConfirming(null);
    setDraft(app.name);
    setDraftArgs(app.args ?? "");
    setEditor({ mode: "edit", id: app.id, exeName: app.exe_name ?? "" });
  };

  const startRemove = (app: AppInfo) => {
    setMessage("");
    setEditor(null);
    setConfirming(app);
  };

  const submitName = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const name = draft.trim();
    if (!editor || !name) return;
    // The arguments travel as plain text; the backend checks and splits them. No path is ever sent.
    const args = draftArgs.trim();
    try {
      const previous = ownIds(apps);
      const list = editor.mode === "add"
        ? await invoke("app_panel_app_register", { name, args })
        : await invoke("app_panel_app_update", { id: editor.id, name, args });
      applyList(list);
      // An app saved in one workspace is listed in that workspace only.
      if (scope && editor.mode === "add" && Array.isArray(list)) {
        const added = ownIds(list as AppInfo[]).filter((id) => !previous.includes(id));
        scope.update((map) => addOwnApps(map, scope.workspaceId, added, previous));
      }
      setEditor(null);
    } catch (error) {
      setMessage(String(error));
      // A pick is used up by one save attempt; naming it again would need a new pick.
      if (editor.mode === "add") setEditor(null);
    }
  };

  /** Removing only edits the list: an open window of that app stays open and keeps its tab. */
  const removeApp = async () => {
    const app = confirming;
    setConfirming(null);
    if (!app) return;
    try {
      if (scope) {
        // Removing leaves the list of this workspace; the saved app goes when no workspace lists it.
        const { unused } = removeOwnApp(scope.map, scope.workspaceId, app.id, ownIds(apps));
        scope.update((map) => removeOwnApp(map, scope.workspaceId, app.id, ownIds(apps)).map);
        if (!unused) return;
      }
      applyList(await invoke("app_panel_app_remove", { id: app.id }));
    } catch (error) {
      setMessage(String(error));
    }
  };

  const activate = (id: string): boolean => {
    const rect = currentRect();
    if (!rect) return false;
    void run("app_panel_activate", { id, rect });
    return true;
  };

  // Apps per workspace: hosted windows nobody owns go to this workspace, closed ones leave every list.
  const liveKey = backend.apps.join("\n");
  useEffect(() => {
    if (!scope || !synced) return;
    const live = liveKey === "" ? [] : liveKey.split("\n");
    const pending = launching.current ? [launching.current] : [];
    scope.update((map) => trackHosted(map, scope.workspaceId, live, pending));
  }, [scope, synced, liveKey]);

  // The first time this workspace sees the full list, its own-app list becomes a copy of it.
  useEffect(() => {
    if (scope && scope.entry.own === null && listLoaded) {
      const own = ownIds(apps);
      scope.update((map) => copyOwnApps(map, scope.workspaceId, own));
    }
  }, [scope, listLoaded, apps]);

  // A saved app no workspace lists (saved through the bridge while this page was not listening) is
  // listed here; otherwise it stays hidden everywhere. Checked once per list from the backend, so a
  // removal that still waits for the backend is not undone.
  useEffect(() => {
    if (!scope || scope.entry.own === null || adoptedVersion.current === listVersion) return;
    adoptedVersion.current = listVersion;
    const own = ownIds(apps);
    scope.update((map) => adoptUnlistedApps(map, scope.workspaceId, own));
  }, [scope, listVersion, apps]);

  // The app shown is remembered for the workspace, so it comes back when the workspace does.
  useEffect(() => {
    if (scope && !parked && state.active !== scope.entry.active) {
      const active = state.active;
      scope.update((map) => rememberActive(map, scope.workspaceId, active));
    }
  }, [scope, parked, state.active]);

  // The window shown belongs to another workspace: this workspace's app is brought forward instead
  // (the other window is hidden, never closed), once per app while the dock or stage shows it.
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

  useEffect(() => {
    onAppsChange?.(state.apps.map((id) => ({ id, name: nameOf(id, apps, seenNames.current) })), state.active);
  }, [state.apps, state.active, apps, onAppsChange]);

  const activateRef = useRef(activate);
  activateRef.current = activate;
  useEffect(() => {
    if (activateRequest && open) activateRef.current(activateRequest.id);
  }, [activateRequest, open]);

  /** Switches the active tab between filling the dock and a free window kept inside it; the backend remembers it per app. */
  const toggleMode = (id: string, free: boolean) => {
    const rect = currentRect();
    if (rect) void run("app_panel_set_mode", { id, free: !free, rect });
  };

  const closeApp = (id: string) => {
    const rect = currentRect();
    if (rect) void run("app_panel_close", { id, rect });
  };

  /** Where the stage is measured for a menu choice (the free card starts from its size). */
  const stageBox = (): Box => {
    if (!stageHost) return FALLBACK_STAGE;
    const rect = stageHost.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  };

  /** Every placement change goes here: the panel opens the dock, and focus moves to the app's tab when the stage slot is gone. */
  const changePlacement = (next: AppPlacement) => {
    if (next.mode === "panel") {
      if (!open && onOpen) onOpen();
      if (open || onOpen) pendingTabFocus.current = true;
    }
    onPlacementChange?.(next);
  };

  const choosePlacement = (id: PlacementOptionId) => {
    changePlacement(placementForOption(id, stageBox(), placement));
  };

  /**
   * Right-click an app (a catalog row, an open app row or the header title, each carrying
   * `data-app-id`): the icon picker for that app opens near it. The header opens it below the title.
   */
  const openIconPicker = (event: ReactMouseEvent<HTMLButtonElement>, below = false) => {
    if (!onAppIconChange) return;
    const id = event.currentTarget.dataset.appId ?? "";
    if (!id) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const left = Math.max(0, Math.min(rect.left, window.innerWidth - PICKER_WIDTH));
    setPicker({ id, top: below ? rect.bottom + 4 : rect.top, left });
  };

  /** An app's mark: the chosen icon, else the app's own icon, else its initials. */
  const RowMark = ({ id, name }: { id: string; name: string }) =>
    <AppMarkGlyph mark={resolveAppMark(appIcons[id], realIcons[id])} name={name} />;

  const onTabPointerDown = (id: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    // Only the hosted app can go to the stage; its tab is the source of the drag.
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
  // Apps per workspace: only the saved apps this workspace lists (all of them until its list is known).
  const listed = scope?.entry.own ?? null;
  const shownOwn = own.filter((app) => listed === null || listed.includes(app.id)).filter(matches);
  // The selection lists the open apps at the top (each with its icon), then the catalog.
  const openApps = state.apps.map((id) => ({ id, name: nameOf(id, apps, seenNames.current) }));
  const activeFree = state.active !== null && (state.free ?? []).includes(state.active);
  // The header names the shown app (its rail mark and name); the selection switches between open apps.
  const activeId = state.active;
  const activeName = activeId !== null ? nameOf(activeId, apps, seenNames.current) : "";

  const activeKind = apps.find((app) => app.id === activeId)?.kind ?? "builtin";
  const designShown = design.active && !launcher && state.apps.length > 0 && activeId !== null;
  const designNode = designShown && activeId !== null
    ? <DesignLayer image={snapshot} app={{ id: activeId, name: activeName, kind: activeKind }} design={design} />
    : null;
  // The agent asked for design mode (design_open): the panel opens so the layer can be drawn.
  useEffect(() => {
    if (design.active && !open) onOpen?.();
  }, [design.active, open, onOpen]);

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
        {designShown ? designNode : covered && state.apps.length > 0 && (snapshot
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
      <header className="app-panel-header">
        <div className="app-panel-title" ref={titleRef}>
          {activeId !== null && !launcher ? (
            <>
              <h2 className="app-panel-current">
                <button
                  className="app-panel-current-select"
                  type="button"
                  title={`${activeName} (drag onto the editor area to move it, right-click to change its icon)`}
                  data-app-id={activeId}
                  onPointerDown={(event) => onTabPointerDown(activeId, event)}
                  onContextMenu={(event) => openIconPicker(event, true)}
                  onClick={() => {
                    // The release of a drag onto the stage is not a click on the title.
                    if (suppressTabClick.current) { suppressTabClick.current = false; return; }
                    activate(activeId);
                  }}
                >
                  <span className="app-panel-current-icon" aria-hidden="true">
                    <RowMark id={activeId} name={activeName} />
                  </span>
                  <span className="app-panel-current-name">{activeName}</span>
                </button>
              </h2>
              <button className="app-panel-current-close" type="button" aria-label={`Close ${activeName}`} title="Close" onClick={() => closeApp(activeId)}>
                <svg {...iconProps}><path d="M7 7l10 10M17 7L7 17" /></svg>
              </button>
            </>
          ) : <h2>Apps</h2>}
          {opening && <span className="app-panel-opening">Opening {opening.name}…</span>}
        </div>
        {activeId !== null && !launcher && (
          <AppPlacementMenu layout={layout} current={effective} onSelect={choosePlacement} />
        )}
        {activeId !== null && !launcher && (
          <button
            className="app-panel-icon-button"
            type="button"
            aria-label="Design"
            title={design.active ? "Close design mode" : "Design mode"}
            aria-pressed={design.active}
            onClick={() => (design.active ? design.close() : void design.open())}
          >
            <svg {...iconProps}><path d="M4 20l4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4z" /><path d="M14 7l3 3" /></svg>
          </button>
        )}
        {activeId !== null && !launcher && (
          <button
            className="app-panel-icon-button app-panel-mode"
            type="button"
            aria-label="Free window"
            title={activeFree ? "Free window: on" : "Free window: off"}
            aria-pressed={activeFree}
            onClick={() => toggleMode(activeId, activeFree)}
          >
            {activeFree
              ? <svg {...iconProps}><rect x="7" y="7" width="10" height="10" rx="1.5" strokeDasharray="2.5 2" /><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
              : <svg {...iconProps}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>}
          </button>
        )}
      </header>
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
      <div ref={contentRef} className="app-panel-content" aria-label="App content" data-empty={launcher ? "true" : "false"}>
        {/* The selection stands in for the content: no still frame or note under it (the frame is absolutely placed and would be drawn over it). */}
        {inStage && !launcher && state.apps.length > 0 && <p className="app-panel-hidden-note">Shown in the stage</p>}
        {!inStage && designShown && designNode}
        {!inStage && !designShown && covered && !launcher && state.apps.length > 0 && (snapshot
          ? <SnapshotView image={snapshot} />
          : <p className="app-panel-hidden-note">Hidden while a dialog is open</p>)}
        {launcher && (
          <div className="app-panel-empty" role="group" aria-label="Apps">
            <div className="app-panel-search">
              <svg {...iconProps}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
              <input className="app-panel-search-input" type="search" aria-label="Search apps" placeholder="Search apps" autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className="app-panel-groups">
              {openApps.length > 0 && (
                <section className="app-panel-group" aria-label="Open apps">
                  <div className="app-panel-group-head"><span>Open apps</span><span className="app-panel-group-count">{openApps.length}</span></div>
                  <div className="app-panel-empty-list">
                    {openApps.map((app) => (
                      <button key={app.id} className="app-panel-empty-item app-panel-empty-open" data-sub={app.id === state.active ? "shown" : undefined} type="button" aria-label={`Show ${app.name}`} onPointerDown={(event) => onTabPointerDown(app.id, event)} onContextMenu={(event) => openIconPicker(event)} data-app-id={app.id} onClick={() => launch(app.id, app.name)}>
                        <span className="app-panel-row-mark" aria-hidden="true"><RowMark id={app.id} name={app.name} /></span>
                        <span className="app-panel-empty-name" title={app.name}>{app.name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {[["Ready-made", shownReady], ["Your apps", shownOwn]].map(([label, group]) => (group as AppInfo[]).length > 0 && (
                <section className="app-panel-group" key={label as string} aria-label={label as string}>
                  <div className="app-panel-group-head"><span>{label as string}</span><span className="app-panel-group-count">{(group as AppInfo[]).length}</span></div>
                  <div className="app-panel-empty-list">
                    {(group as AppInfo[]).map((app) => (
                      <div key={app.id} className="app-panel-empty-row" role="presentation">
                        <button className="app-panel-empty-item" data-sub={app.kind === "builtin" ? "web" : "stopped"} type="button" aria-label={`Open ${app.name}`} onPointerDown={(event) => onTabPointerDown(app.id, event)} onContextMenu={(event) => openIconPicker(event)} data-app-id={app.id} onClick={() => launch(app.id, app.name)}>
                          <span className="app-panel-row-mark" aria-hidden="true"><RowMark id={app.id} name={app.name} /></span>
                          <span className="app-panel-empty-name" title={app.name}>{app.name}</span>
                          {app.kind === "web" && <span className="app-panel-web-badge">web</span>}
                        </button>
                        {label === "Your apps" && <>
                          <button className="app-panel-menu-action" type="button" aria-label={`Edit ${app.name}`} title="Edit" onClick={(event) => startEdit(app, event.currentTarget)}>
                            <svg {...iconProps}><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                          </button>
                          <button className="app-panel-menu-action" type="button" aria-label={`Remove ${app.name}`} title="Remove" onClick={() => startRemove(app)}>
                            <svg {...iconProps}><path d="M7 7l10 10M17 7L7 17" /></svg>
                          </button>
                        </>}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
              {shownReady.length + shownOwn.length === 0 && <p className="app-panel-no-match">No app matches</p>}
            </div>
            <div className="app-panel-empty-footer">
              <button className="app-panel-empty-ai" type="button" disabled={!isWindowsPlatform()} title={isWindowsPlatform() ? undefined : "Windows only for now"} onClick={() => setAiOpen(true)}>
                <svg {...iconProps}><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /></svg>
                <span>Add with AI</span>
              </button>
              <button className="app-panel-empty-add" type="button" disabled={picking} onClick={() => void addApp()}>Add app…</button>
            </div>
          </div>
        )}
      </div>
    </aside>}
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
