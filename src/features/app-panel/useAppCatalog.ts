import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { READY_MADE_APPS, type AppInfo } from "./apps";
import { addOwnApps, adoptUnlistedApps, copyOwnApps, removeOwnApp } from "./workspaceApps";
import type { AppScope } from "./useWorkspaceApps";

export type AppEditor = { mode: "add" } | { mode: "edit"; id: string; exeName: string };

const ownIds = (list: readonly AppInfo[]) => list.filter((app) => app.kind === "custom" || app.kind === "web").map((app) => app.id);

/**
 * Manages the app catalog (ready-made and saved apps), backend sync, workspace own-app scoping,
 * and add/edit/remove flows.
 */
export function useAppCatalog({
  browse,
  opening,
  scope,
  setMessage,
}: {
  browse: boolean;
  opening: boolean;
  scope: AppScope | null;
  setMessage: (msg: string) => void;
}) {
  const [apps, setApps] = useState<AppInfo[]>([...READY_MADE_APPS]);
  const [listLoaded, setListLoaded] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const adoptedVersion = useRef(0);
  const seenNames = useRef(new Map<string, string>());
  const [editor, setEditor] = useState<AppEditor | null>(null);
  const editTrigger = useRef<HTMLElement | null>(null);
  const wasEditing = useRef(false);
  const [draft, setDraft] = useState("");
  const [draftArgs, setDraftArgs] = useState("");
  const [confirming, setConfirming] = useState<AppInfo | null>(null);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    if (editor) { wasEditing.current = true; return; }
    if (!wasEditing.current) return;
    wasEditing.current = false;
    const trigger = editTrigger.current;
    editTrigger.current = null;
    if (trigger?.isConnected) trigger.focus();
  }, [editor]);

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

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list")
      .then((list) => { if (!cancelled) applyList(list); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [applyList]);

  useEffect(() => {
    if (!isTauri() || !browse) return;
    let cancelled = false;
    invoke<AppInfo[]>("app_panel_apps_list")
      .then((list) => { if (!cancelled) applyList(list); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [browse, applyList]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    listen<AppInfo[]>("app-panel-apps-changed", (event) => {
      if (cancelled) return;
      const list = event.payload;
      const previous = ownIds(appsRef.current);
      const known = listLoadedRef.current;
      applyList(list);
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

  useEffect(() => {
    if (scope && scope.entry.own === null && listLoaded) {
      const own = ownIds(apps);
      scope.update((map) => copyOwnApps(map, scope.workspaceId, own));
    }
  }, [scope, listLoaded, apps]);

  useEffect(() => {
    if (!scope || scope.entry.own === null || adoptedVersion.current === listVersion) return;
    adoptedVersion.current = listVersion;
    const own = ownIds(apps);
    scope.update((map) => adoptUnlistedApps(map, scope.workspaceId, own));
  }, [scope, listVersion, apps]);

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
    const args = draftArgs.trim();
    try {
      const previous = ownIds(apps);
      const list = editor.mode === "add"
        ? await invoke("app_panel_app_register", { name, args })
        : await invoke("app_panel_app_update", { id: editor.id, name, args });
      applyList(list);
      if (scope && editor.mode === "add" && Array.isArray(list)) {
        const added = ownIds(list as AppInfo[]).filter((id) => !previous.includes(id));
        scope.update((map) => addOwnApps(map, scope.workspaceId, added, previous));
      }
      setEditor(null);
    } catch (error) {
      setMessage(String(error));
      if (editor.mode === "add") setEditor(null);
    }
  };

  const removeApp = async () => {
    const app = confirming;
    setConfirming(null);
    if (!app) return;
    try {
      if (scope) {
        const { unused } = removeOwnApp(scope.map, scope.workspaceId, app.id, ownIds(apps));
        scope.update((map) => removeOwnApp(map, scope.workspaceId, app.id, ownIds(apps)).map);
        if (!unused) return;
      }
      applyList(await invoke("app_panel_app_remove", { id: app.id }));
    } catch (error) {
      setMessage(String(error));
    }
  };

  return {
    apps,
    seenNames,
    editor,
    setEditor,
    draft,
    setDraft,
    draftArgs,
    setDraftArgs,
    confirming,
    setConfirming,
    picking,
    addApp,
    startEdit,
    startRemove,
    submitName,
    removeApp,
  };
}
