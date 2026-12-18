import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { askWorkspaceName } from "../workspace/workspaceNameStore";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createInitialTerminalGroups, closeTerminalGroup as closeTerminalGroupState, createTerminalGroup, moveTerminalBetweenGroups, renameTerminalGroup as renameTerminalGroupState, selectTerminalGroup as selectTerminalGroupState } from "./terminalWorkspaceActions";
import { buildTerminalLayout, removeTerminal, swapTerminalPositions, terminalViewKey, updateSplitRatio } from "./terminalLayoutTree";
import type { TerminalDockEdge } from "./floatingTerminalLayout";
import type { LayoutNode, TerminalSession, TerminalWorkspace } from "./terminalTypes";
import { syncTerminalGroups, updateActiveTerminalGroup, updateTerminalGroup, changeDirectoryCommand, TERMINAL_WORKSPACES_STORAGE_KEY, type PersistedTerminalWorkspace, type TerminalWorkspaceState } from "./terminalWorkspaceState";
import { mergeWorkspaceFolders } from "../workspace/workspaceFolders";
import { isPristineWorkspace, resolveOpenFolder } from "../workspace/workspaceMatch";
import { editorOperationKey, isEditorTabUnsaved, withoutEditorTabs, type EditorWorkspaceState } from "../editor/editorWorkspaceState";
import { releaseEditorTabModel } from "../editor/editorModelStore";
import { askTerminalConfirm } from "./terminalConfirm";
import { moveAgentChildrenWithParent } from "../agents/agentTerminals";

type TerminalWorkspacesArgs = {
  terminalWorkspaceState: TerminalWorkspaceState;
  setTerminalWorkspaceState: Dispatch<SetStateAction<TerminalWorkspaceState>>;
  terminals: TerminalSession[];
  setTerminals: Dispatch<SetStateAction<TerminalSession[]>>;
  setEditingTerminalId: Dispatch<SetStateAction<string | null>>;
  setTerminalViews: Dispatch<SetStateAction<Record<string, string | null>>>;
  editorWorkspaces: Record<string, EditorWorkspaceState>;
  setEditorWorkspaces: Dispatch<SetStateAction<Record<string, EditorWorkspaceState>>>;
  editorOperationIdsRef: RefObject<Map<string, number>>;
  showToast: (message: string) => void;
  dismissToast: () => void;
};

export function useTerminalWorkspaces({ terminalWorkspaceState, setTerminalWorkspaceState, terminals, setTerminals, setEditingTerminalId, setTerminalViews, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, showToast, dismissToast }: TerminalWorkspacesArgs) {
  const activeTerminalWorkspace = terminalWorkspaceState.workspaces.find((workspace) => workspace.id === terminalWorkspaceState.activeId) ?? terminalWorkspaceState.workspaces[0];
  const repoPath = activeTerminalWorkspace?.rootPath ?? "";
  const terminalDirectoryTargetsRef = useRef(new Map<string, string>());
  const terminalDirectoryWritesRef = useRef(new Map<string, Promise<void>>());

  const updateTerminalWorkspace = useCallback((workspaceId: string, update: (workspace: TerminalWorkspace) => TerminalWorkspace) => {
    setTerminalWorkspaceState((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => workspace.id === workspaceId ? update(workspace) : workspace),
    }));
  }, []);

  const addTerminalGroup = useCallback(() => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = createTerminalGroup({ groups: current.groups, activeGroupId: current.activeGroupId });
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const chooseTerminalGroup = useCallback((groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || groupId === workspace.activeGroupId) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = selectTerminalGroupState({ groups: current.groups, activeGroupId: current.activeGroupId }, groupId);
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const moveTerminalToGroup = useCallback((sessionId: string, groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      // Sub-agents follow their parent, so they stay listed under it in the new group (issue #187).
      const next = moveAgentChildrenWithParent(moveTerminalBetweenGroups({ groups: current.groups, activeGroupId: current.activeGroupId }, sessionId, groupId), sessionId, terminals);
      return syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
    setTerminalViews((current) => ({ ...current, [terminalViewKey(workspace.id, workspace.activeGroupId)]: null }));
  }, [activeTerminalWorkspace, terminals, updateTerminalWorkspace]);

  const closeTerminalGroup = useCallback((groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const next = closeTerminalGroupState({ groups: current.groups, activeGroupId: current.activeGroupId }, groupId);
      return next === current || next.groups === current.groups ? current : syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const dockTerminalToTiledLayout = useCallback((sessionId: string, edge: TerminalDockEdge) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    updateTerminalWorkspace(workspaceId, (workspace) => {
      const group = workspace.groups.find((item) => item.id === workspace.activeGroupId);
      if (!group?.terminalIds.includes(sessionId)) return workspace;
      const remainingIds = group.terminalIds.filter((id) => id !== sessionId);
      const remainingLayout = group.layout
        ? removeTerminal(group.layout, sessionId)
        : remainingIds.length > 0 ? buildTerminalLayout(remainingIds) : null;
      const terminalNode: LayoutNode = { type: "terminal", sessionId };
      const direction = edge === "left" || edge === "right" ? "horizontal" : "vertical";
      const before = edge === "left" || edge === "top";
      const layout: LayoutNode = remainingLayout
        ? { type: "split", id: crypto.randomUUID(), direction, ratio: 0.5, children: before ? [terminalNode, remainingLayout] : [remainingLayout, terminalNode] }
        : terminalNode;
      return updateTerminalGroup(workspace, group.id, (current) => ({ ...current, layout }));
    });
  }, [activeTerminalWorkspace?.id, updateTerminalWorkspace]);

  const renameTerminalGroup = useCallback((workspaceId: string, groupId: string, name: string) => {
    const workspace = terminalWorkspaceState.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    const duplicate = workspace.groups.some((group) => group.id !== groupId && group.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
    if (duplicate) {
      showToast("Choose a unique terminal group name.");
      return;
    }
    updateTerminalWorkspace(workspaceId, (current) => {
      const currentGroups = { groups: current.groups, activeGroupId: current.activeGroupId };
      const next = renameTerminalGroupState(currentGroups, groupId, name);
      return next === currentGroups ? current : syncTerminalGroups(current, next.groups, next.activeGroupId);
    });
  }, [showToast, terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  useEffect(() => {
    try {
      localStorage.setItem(TERMINAL_WORKSPACES_STORAGE_KEY, JSON.stringify({
        workspaces: terminalWorkspaceState.workspaces.map(({ id, name, rootPath, folderPaths, groups, activeGroupId, lastUsedAt }) => ({
          id,
          name,
          rootPath,
          folderPaths,
          groups: groups.map(({ id: groupId, name: groupName }) => ({ id: groupId, name: groupName })),
          activeGroupId,
          ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
        } satisfies PersistedTerminalWorkspace)),
        activeId: terminalWorkspaceState.activeId,
      }));
    } catch (reason) {
      showToast(`Could not save terminal workspaces: ${String(reason)}`);
    }
  }, [showToast, terminalWorkspaceState]);

  const focusTerminal = useCallback((id: string) => {
    const owner = terminalWorkspaceState.workspaces.find((workspace) => workspace.terminalIds.includes(id));
    if (owner) {
      const group = owner.groups.find((item) => item.terminalIds.includes(id));
      if (group) updateTerminalWorkspace(owner.id, (workspace) => updateTerminalGroup(workspace, group.id, (current) => ({ ...current, activeTerminalId: id })));
    }
  }, [terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  const moveTerminal = useCallback((sourceId: string, targetId: string) => {
    if (sourceId === targetId || !activeTerminalWorkspace) return;
    updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
      ...group,
      layout: group.layout ? swapTerminalPositions(group.layout, sourceId, targetId) : null,
      activeTerminalId: sourceId,
    })));
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const resizeLayoutSplit = useCallback((splitId: string, ratio: number) => {
    if (!activeTerminalWorkspace) return;
    updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
      ...group,
      layout: group.layout ? updateSplitRatio(group.layout, splitId, ratio) : null,
    })));
  }, [activeTerminalWorkspace, updateTerminalWorkspace]);

  const activateWorkspace = useCallback((id: string) => {
    if (!terminalWorkspaceState.workspaces.some((workspace) => workspace.id === id)) return;
    setEditingTerminalId(null);
    const lastUsedAt = Date.now();
    setTerminalWorkspaceState((current) => ({
      ...current,
      activeId: id,
      workspaces: current.workspaces.map((workspace) => workspace.id === id ? { ...workspace, lastUsedAt } : workspace),
    }));
  }, [terminalWorkspaceState.workspaces]);

  const sendTerminalDirectoryCommand = useCallback((workspaceId: string, terminal: TerminalSession, path: string) => {
    const sessionKey = JSON.stringify([workspaceId, terminal.id]);
    const normalizedPath = navigator.userAgent.includes("Windows") ? path.replace(/\//g, "\\").toLocaleLowerCase() : path;
    const targets = terminalDirectoryTargetsRef.current;
    const writes = terminalDirectoryWritesRef.current;
    if (targets.get(sessionKey) === normalizedPath) return writes.get(sessionKey) ?? Promise.resolve();

    targets.set(sessionKey, normalizedPath);
    const previousWrite = writes.get(sessionKey) ?? Promise.resolve();
    const write = previousWrite.catch(() => undefined).then(async () => {
      if (targets.get(sessionKey) !== normalizedPath) return;
      await invoke<void>("write_terminal", { sessionId: terminal.id, data: changeDirectoryCommand(terminal.shell, path) });
    });
    writes.set(sessionKey, write);
    void write.then(
      () => { if (writes.get(sessionKey) === write) writes.delete(sessionKey); },
      () => {
        if (targets.get(sessionKey) === normalizedPath) targets.delete(sessionKey);
        if (writes.get(sessionKey) === write) writes.delete(sessionKey);
      },
    );
    return write;
  }, []);

  const activateWorkspaceFolder = useCallback(async (path: string, additions: string[] = [], options: { changeTerminalDirectory?: boolean } = {}) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    const rootChanged = workspace.rootPath !== path;
    updateTerminalWorkspace(workspace.id, (current) => {
      const folderPaths = mergeWorkspaceFolders(current.folderPaths, [...additions, ...(path ? [path] : [])]);
      return { ...current, folderPaths, rootPath: path && folderPaths.includes(path) ? path : "" };
    });
    if (!path || !rootChanged || options.changeTerminalDirectory === false || !isTauri()) return;
    const terminal = terminals.find((item) => item.id === workspace.activeTerminalId && workspace.terminalIds.includes(item.id));
    if (!terminal) return;
    try {
      await sendTerminalDirectoryCommand(workspace.id, terminal, path);
    } catch (reason) {
      showToast(`Could not change terminal working directory: ${String(reason)}`);
    }
  }, [activeTerminalWorkspace, sendTerminalDirectoryCommand, showToast, terminals, updateTerminalWorkspace]);

  const createWorkspace = useCallback(async () => {
    const ordinal = terminalWorkspaceState.workspaces.length + 1;
    const name = await askWorkspaceName({ title: "New workspace", initialName: `Workspace ${ordinal}`, confirmLabel: "Create" });
    if (!name) return;
    if (terminalWorkspaceState.workspaces.some((workspace) => workspace.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("Choose a unique workspace name.");
      return;
    }
    const workspace: TerminalWorkspace = {
      id: crypto.randomUUID(),
      name,
      rootPath: "",
      folderPaths: [],
      terminalIds: [],
      activeTerminalId: null,
      layout: null,
      ...createInitialTerminalGroups(),
    };
    setTerminalWorkspaceState((current) => ({ workspaces: [...current.workspaces, workspace], activeId: workspace.id }));
  }, [showToast, terminalWorkspaceState.workspaces]);

  // Renames the given workspace (a row action) or the active one through the name dialog.
  const renameWorkspace = useCallback(async (workspaceId?: string) => {
    const target = terminalWorkspaceState.workspaces.find((workspace) => workspace.id === (workspaceId ?? activeTerminalWorkspace?.id));
    if (!target) return;
    const name = await askWorkspaceName({ title: "Rename workspace", initialName: target.name, confirmLabel: "Rename" });
    if (!name) return;
    if (terminalWorkspaceState.workspaces.some((workspace) => workspace.id !== target.id && workspace.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("Choose a unique workspace name.");
      return;
    }
    updateTerminalWorkspace(target.id, (workspace) => ({ ...workspace, name }));
  }, [activeTerminalWorkspace?.id, showToast, terminalWorkspaceState.workspaces, updateTerminalWorkspace]);

  // Deletes the given workspace (a row action) or the active one; always confirmed first.
  const deleteWorkspace = useCallback(async (workspaceId?: string) => {
    const target = terminalWorkspaceState.workspaces.find((workspace) => workspace.id === (workspaceId ?? activeTerminalWorkspace?.id));
    if (!target || terminalWorkspaceState.workspaces.length <= 1) return;
    const unsavedTabs = (editorWorkspaces[target.id]?.tabs ?? []).filter(isEditorTabUnsaved);
    const unsavedWarning = unsavedTabs.length > 0
      ? ` Unsaved changes in ${unsavedTabs.map((tab) => tab.name).join(", ")} will be discarded.`
      : "";
    const confirmed = await askTerminalConfirm({ title: `Delete workspace "${target.name}"?`, message: `Its terminals will be closed.${unsavedWarning}`, confirmLabel: "Delete workspace" });
    if (!confirmed) return;
    for (const tab of editorWorkspaces[target.id]?.tabs ?? []) releaseEditorTabModel(tab.id, target.id);
    for (const key of [...editorOperationIdsRef.current.keys()]) {
      if ((JSON.parse(key) as [string, string])[0] === target.id) editorOperationIdsRef.current.delete(key);
    }
    setEditorWorkspaces((current) => {
      if (!(target.id in current)) return current;
      const { [target.id]: _removed, ...rest } = current;
      return rest;
    });

    const closeResults = await Promise.allSettled(target.terminalIds.map((id) => isTauri() ? invoke("close_terminal", { sessionId: id }) : Promise.resolve()));
    const failed = closeResults.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") showToast(`Could not close a workspace terminal: ${String(failed.reason)}`);
    setTerminals((current) => current.filter((terminal) => !target.terminalIds.includes(terminal.id)));
    setEditingTerminalId(null);
    setTerminalWorkspaceState((current) => {
      const workspaces = current.workspaces.filter((workspace) => workspace.id !== target.id);
      return { workspaces, activeId: current.activeId === target.id ? workspaces[0]?.id ?? "" : current.activeId };
    });
  }, [activeTerminalWorkspace?.id, editorWorkspaces, showToast, terminalWorkspaceState.workspaces]);

  const addWorkspaceFolders = useCallback(async () => {
    if (!isTauri()) {
      showToast("Launch the desktop app to add workspace folders.");
      return;
    }
    if (!activeTerminalWorkspace) return;
    const selection = await open({
      directory: true,
      multiple: true,
      title: "Add Workspace Folders",
      defaultPath: repoPath || undefined,
    });
    const additions = selection === null ? [] : typeof selection === "string" ? [selection] : selection;
    if (additions.length === 0) return;
    dismissToast();
    await activateWorkspaceFolder(additions[additions.length - 1], additions, { changeTerminalDirectory: false });
  }, [activeTerminalWorkspace, activateWorkspaceFolder, dismissToast, repoPath, showToast]);

  // Open folder: a folder that belongs to a saved workspace opens that workspace; any other folder gets a new one.
  const openFolderWorkspace = useCallback(async () => {
    if (!isTauri()) {
      showToast("Launch the desktop app to open a folder.");
      return;
    }
    const selection = await open({ directory: true, multiple: false, title: "Open Folder", defaultPath: repoPath || undefined });
    if (typeof selection !== "string" || selection === "") return;
    dismissToast();
    // The active workspace is taken over only when nothing in it is in use; otherwise a new workspace is created.
    const editorTabs = activeTerminalWorkspace ? editorWorkspaces[activeTerminalWorkspace.id]?.tabs.length ?? 0 : 0;
    const pristineId = activeTerminalWorkspace && isPristineWorkspace(activeTerminalWorkspace, editorTabs) ? activeTerminalWorkspace.id : null;
    const decision = resolveOpenFolder(selection, terminalWorkspaceState.workspaces, { reuseId: pristineId });
    if (decision.kind === "existing") {
      activateWorkspace(decision.id);
      return;
    }
    if (decision.kind === "reuse") {
      const lastUsedAt = Date.now();
      setEditingTerminalId(null);
      setTerminalWorkspaceState((current) => ({
        ...current,
        activeId: decision.id,
        workspaces: current.workspaces.map((workspace) => workspace.id === decision.id
          ? { ...workspace, name: decision.name, rootPath: selection, folderPaths: [selection], lastUsedAt }
          : workspace),
      }));
      return;
    }
    const workspace: TerminalWorkspace = {
      id: crypto.randomUUID(),
      name: decision.name,
      rootPath: selection,
      folderPaths: [selection],
      terminalIds: [],
      activeTerminalId: null,
      layout: null,
      lastUsedAt: Date.now(),
      ...createInitialTerminalGroups(),
    };
    setEditingTerminalId(null);
    setTerminalWorkspaceState((current) => ({ workspaces: [...current.workspaces, workspace], activeId: workspace.id }));
  }, [activateWorkspace, activeTerminalWorkspace, dismissToast, editorWorkspaces, repoPath, showToast, terminalWorkspaceState.workspaces]);

  const removeWorkspaceFolder = useCallback(async (path: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(path)) return;
    // Tabs under this folder close with it, so ask first and leave the folder in place if the user cancels.
    const folderTabs = (editorWorkspaces[workspace.id]?.tabs ?? []).filter((tab) => tab.root === path);
    const unsavedNames = folderTabs.filter(isEditorTabUnsaved).map((tab) => tab.name);
    const savingNames = folderTabs.filter((tab) => tab.isSaving).map((tab) => tab.name);
    const prompts = [
      unsavedNames.length > 0 ? `Discard unsaved changes to ${unsavedNames.join(", ")}?` : "",
      savingNames.length > 0 ? `${savingNames.join(", ")} still saving. Remove anyway? The save will finish in the background.` : "",
    ].filter(Boolean);
    if (prompts.length > 0 && !(await askTerminalConfirm({ title: "Remove folder from this workspace?", message: prompts.join("\n"), confirmLabel: "Remove folder" }))) return;
    if (folderTabs.length > 0) {
      const removedIds = new Set(folderTabs.map((tab) => tab.id));
      for (const tabId of removedIds) {
        editorOperationIdsRef.current.delete(editorOperationKey(workspace.id, tabId));
        releaseEditorTabModel(tabId, workspace.id);
      }
      setEditorWorkspaces((current) => {
        const editor = current[workspace.id];
        if (!editor) return current;
        return { ...current, [workspace.id]: withoutEditorTabs(editor, removedIds) };
      });
    }
    const folderPaths = workspace.folderPaths.filter((folder) => folder !== path);
    const rootPath = workspace.rootPath === path ? folderPaths[folderPaths.length - 1] ?? "" : workspace.rootPath;
    updateTerminalWorkspace(workspace.id, (current) => ({
      ...current,
      folderPaths: current.folderPaths.filter((folder) => folder !== path),
      rootPath: current.rootPath === path ? rootPath : current.rootPath,
    }));
    if (workspace.rootPath !== path) return;
    if (!rootPath || !isTauri()) return;
    const terminal = terminals.find((item) => item.id === workspace.activeTerminalId && workspace.terminalIds.includes(item.id));
    if (!terminal) return;
    void sendTerminalDirectoryCommand(workspace.id, terminal, rootPath).catch((reason) => {
      showToast(`Could not change terminal working directory: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, editorWorkspaces, sendTerminalDirectoryCommand, showToast, terminals, updateTerminalWorkspace]);

  return {
    activeTerminalWorkspace, updateTerminalWorkspace, addTerminalGroup, chooseTerminalGroup, moveTerminalToGroup, closeTerminalGroup,
    dockTerminalToTiledLayout, renameTerminalGroup, focusTerminal, moveTerminal, resizeLayoutSplit, activateWorkspace, createWorkspace,
    renameWorkspace, deleteWorkspace, addWorkspaceFolders, activateWorkspaceFolder, removeWorkspaceFolder, openFolderWorkspace,
  };
}
