import { useCallback, useEffect, useMemo, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { DiffVersions } from "../git/diffEditorModel";
import type { CommitFileChange, CommitInfo } from "../git/gitTypes";
import type { AppSettings } from "../settings/SettingsDialog";
import type { ToolId } from "../workspace/toolDefinitions";
import type { TerminalWorkspace } from "../terminal/terminalTypes";
import type { EditorFileTab } from "./CodeWorkspace";
import { releaseEditorTabModel, retainEditorTab } from "./editorModelStore";
import { detectEditorLanguage } from "./editorLanguages";
import { disposeTypeScriptTabSync, syncOpenTypeScriptTabs } from "./monacoRuntime";
import { createEmptyEditorWorkspaceState, editorOperationKey, editorResourceKey, isEditorTabUnsaved, normalizeEditorNewlines, preserveEditorLineEndings, withoutEditorTabs, type EditorWorkspaceState } from "./editorWorkspaceState";

const WORKSPACE_FILE_PREVIEW_LIMIT = 1024 * 1024;
type EditorSnapshot = { shortId: string; message: string; changeKind: string; author: string; timestamp: number };
type EditorFileRequest = { id: string; root: string; path: string; name: string; size?: number; sourceCommitId?: string; sourceLabel?: string; snapshot?: EditorSnapshot; view?: "text" | "diff"; diffStaged?: boolean };

type UseEditorFilesArgs = {
  activeTerminalWorkspace: TerminalWorkspace | undefined;
  editorWorkspaces: Record<string, EditorWorkspaceState>;
  setEditorWorkspaces: Dispatch<SetStateAction<Record<string, EditorWorkspaceState>>>;
  editorOperationIdsRef: RefObject<Map<string, number>>;
  settings: AppSettings;
  repoPath: string;
  setActiveMainView: Dispatch<SetStateAction<"code" | "terminals">>;
  setActiveTool: Dispatch<SetStateAction<ToolId>>;
};

export function useEditorFiles({ activeTerminalWorkspace, editorWorkspaces, setEditorWorkspaces, editorOperationIdsRef, settings, repoPath, setActiveMainView, setActiveTool }: UseEditorFilesArgs) {
  const nextEditorOperationIdRef = useRef(0);
  const savingEditorFilesRef = useRef(new Set<string>());
  const pendingEditorSavesRef = useRef(new Map<string, Promise<void>>());
  const autoSaveTimersRef = useRef(new Map<string, { content: string; timer: ReturnType<typeof setTimeout> | null }>());
  const autoSaveQueuedRef = useRef(new Set<string>());
  const openEditorFile = useCallback(async (request: EditorFileRequest, targetWorkspaceId?: string) => {
    const workspaceId = targetWorkspaceId ?? activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    const tabId = request.id;
    const operationKey = editorOperationKey(workspaceId, tabId);
    const resourceKey = editorResourceKey(request.path);
    setActiveMainView("code");
    setActiveTool((tool) => (tool === "terminal" ? "explorer" : tool));
    const workspace = editorWorkspaces[workspaceId] ?? createEmptyEditorWorkspaceState();
    const existing = workspace.tabs.find((tab) => tab.id === tabId);
    const isDiffRequest = request.view === "diff";
    // Diff tabs reload on every open so the patch never goes stale.
    const shouldLoad = !existing || existing.status === "error" || (isDiffRequest && existing.view === "diff");
    if (!existing) retainEditorTab(tabId, workspaceId);
    const operationId = shouldLoad ? ++nextEditorOperationIdRef.current : null;
    if (operationId !== null) editorOperationIdsRef.current.set(operationKey, operationId);
    setEditorWorkspaces((current) => {
      const currentWorkspace = current[workspaceId] ?? workspace;
      const currentTab = currentWorkspace.tabs.find((tab) => tab.id === tabId);
      const currentGroup = currentWorkspace.groups.find((group) => group.tabIds.includes(tabId));
      const targetGroupId = currentGroup?.id ?? currentWorkspace.activeGroupId;
      const groups = currentWorkspace.groups.map((group) => {
        if (group.id !== targetGroupId) return group;
        return {
          ...group,
          tabIds: currentTab ? group.tabIds : [...group.tabIds, tabId],
          activeTabId: tabId,
        };
      });
      const tabs = currentTab
        ? currentWorkspace.tabs.map((tab) => tab.id === tabId && (tab.status === "error" || (isDiffRequest && tab.view === "diff")) ? { ...tab, status: "loading" as const, error: null } : tab)
        : [...currentWorkspace.tabs, { id: tabId, root: request.root, path: request.path, name: request.name, status: "loading" as const, content: null, savedContent: null, error: null, sourceLabel: request.sourceLabel ?? null, sourceCommitId: request.sourceCommitId ?? null, snapshot: request.snapshot ?? null, view: request.view, diffStaged: request.diffStaged ?? null, isSaving: false, saveError: null }];
      return { ...current, [workspaceId]: { ...currentWorkspace, tabs, groups, activeGroupId: targetGroupId } };
    });
    if (!shouldLoad || operationId === null) return;

    const isCurrentOperation = () => editorOperationIdsRef.current.get(operationKey) === operationId;
    const updateTab = (update: (tab: EditorFileTab) => EditorFileTab) => {
      if (!isCurrentOperation()) return;
      setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((tab) => tab.id === tabId ? update(tab) : tab) } };
      });
    };

    if (request.size !== undefined && request.size > WORKSPACE_FILE_PREVIEW_LIMIT) {
      updateTab((tab) => ({ ...tab, status: "error", error: "This file exceeds the 1 MiB preview limit." }));
      return;
    }
    if (!isTauri()) {
      updateTab((tab) => ({ ...tab, status: "error", error: "File preview is available in the desktop app." }));
      return;
    }

    if (request.view === "diff") {
      try {
        const patchRequest = request.sourceCommitId
          ? invoke<string>("git_commit_file_diff", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
          : invoke<string>("git_diff", { path: request.root, filePath: request.path, staged: request.diffStaged });
        // Full texts feed the Monaco diff; if they cannot be read the tab keeps the patch view.
        const versionsRequest = request.sourceCommitId
          ? invoke<DiffVersions>("git_commit_file_versions", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
          : invoke<DiffVersions>("git_diff_versions", { path: request.root, filePath: request.path, staged: request.diffStaged === true });
        const [diff, versions] = await Promise.all([patchRequest, versionsRequest.catch((): null => null)]);
        if (!isCurrentOperation()) return;
        if (diff.length > WORKSPACE_FILE_PREVIEW_LIMIT) {
          updateTab((tab) => ({ ...tab, status: "error", error: "This diff exceeds the 1 MiB preview limit." }));
          return;
        }
        updateTab((tab) => request.sourceCommitId
          ? ({ ...tab, status: "ready", content: diff, savedContent: diff, diffVersions: versions, sourceLabel: request.sourceLabel ?? "Commit changes", sourceCommitId: request.sourceCommitId, snapshot: request.snapshot ?? null, saveError: null })
          : ({ ...tab, status: "ready", content: diff, savedContent: diff, diffVersions: versions, sourceLabel: request.diffStaged ? "Index snapshot" : "Working tree snapshot", sourceCommitId: null, snapshot: null, saveError: null }));
      } catch (reason) {
        // The backend reports an oversized patch as a raw "too large" error; show the same state as the length check.
        const message = String(reason);
        const error = message.toLowerCase().includes("too large") ? "This diff exceeds the 1 MiB preview limit." : message;
        updateTab((tab) => ({ ...tab, status: "error", error }));
      }
      return;
    }

    try {
      const pendingSave = pendingEditorSavesRef.current.get(resourceKey);
      if (pendingSave) await pendingSave.catch(() => undefined);
      if (!isCurrentOperation()) return;
      const result = request.sourceCommitId
        ? await invoke<{ content: string; sourceLabel: string }>("git_commit_file_content", { path: request.root, commitId: request.sourceCommitId, filePath: request.path })
        : { content: await invoke<string>("read_workspace_text_file", { root: request.root, path: request.path }), sourceLabel: "Workspace file" };
      updateTab((tab) => ({ ...tab, status: "ready", content: result.content, savedContent: result.content, sourceLabel: result.sourceLabel, sourceCommitId: request.sourceCommitId ?? null, snapshot: request.snapshot ?? null, saveError: null }));
    } catch (reason) {
      const message = String(reason);
      const normalized = message.toLowerCase();
      const error = normalized.includes("binary")
        ? "Binary file preview is unavailable."
        : normalized.includes("utf-8")
          ? "This file isn't UTF-8 text and can't be previewed."
          : normalized.includes("too large")
            ? "This file exceeds the 1 MiB preview limit."
            : message;
      updateTab((tab) => ({ ...tab, status: "error", error }));
    }
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);
  const openCommitFileInEditor = useCallback((commit: CommitInfo, file: CommitFileChange, root: string = repoPath) => {
    void openEditorFile({ id: `commitdiff:${root}:${commit.id}:${file.path}`, view: "diff", root, path: file.path, name: file.path.split(/[\\/]/).pop() ?? file.path, sourceCommitId: commit.id, sourceLabel: `${commit.shortId} · ${file.kind}`, snapshot: { shortId: commit.shortId, message: commit.message, changeKind: file.kind, author: commit.author, timestamp: commit.timestamp } });
    setActiveMainView("code");
  }, [openEditorFile, repoPath]);
  const updateEditorFileContent = useCallback((tabId: string, content: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return {
        ...current,
        [workspaceId]: {
          ...workspace,
          tabs: workspace.tabs.map((tab) => tab.id === tabId && !tab.sourceCommitId && tab.view !== "diff"
            ? { ...tab, content, saveError: null }
            : tab),
        },
      };
    });
  }, [activeTerminalWorkspace?.id]);
  const saveEditorFile = useCallback(async (tabId: string, targetWorkspaceId?: string) => {
    const workspaceId = targetWorkspaceId ?? activeTerminalWorkspace?.id;
    if (!workspaceId || !isTauri()) return;
    const tab = editorWorkspaces[workspaceId]?.tabs.find((candidate) => candidate.id === tabId);
    if (!tab || tab.status !== "ready" || tab.sourceCommitId || tab.view === "diff" || tab.content === null || tab.savedContent === null) return;
    if (normalizeEditorNewlines(tab.content) === normalizeEditorNewlines(tab.savedContent)) return;

    const operationKey = editorOperationKey(workspaceId, tabId);
    const resourceKey = editorResourceKey(tab.path);
    if (savingEditorFilesRef.current.has(resourceKey)) return;
    const operationId = ++nextEditorOperationIdRef.current;
    editorOperationIdsRef.current.set(operationKey, operationId);
    savingEditorFilesRef.current.add(resourceKey);
    const contentToSave = preserveEditorLineEndings(tab.content, tab.savedContent);
    const expectedContent = tab.savedContent;
    const isCurrentOperation = () => editorOperationIdsRef.current.get(operationKey) === operationId;
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, isSaving: true, saveError: null } : item) } };
    });

    let pendingSave: Promise<void> | null = null;
    try {
      pendingSave = invoke<void>("write_workspace_text_file", { root: tab.root, path: tab.path, content: contentToSave, expectedContent });
      pendingEditorSavesRef.current.set(resourceKey, pendingSave);
      await pendingSave;
      if (!isCurrentOperation()) return;
      setEditorWorkspaces((current) => {
        const workspace = current[workspaceId];
        if (!workspace) return current;
        return {
          ...current,
          [workspaceId]: {
            ...workspace,
            tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, savedContent: contentToSave, isSaving: false, saveError: null } : item),
          },
        };
      });
    } catch (reason) {
      if (!isCurrentOperation()) return;
      const message = String(reason);
      const normalized = message.toLowerCase();
      const saveError = normalized.includes("changed on disk")
        ? "The file changed on disk. Your edits remain here; copy them before closing the tab and reopening the latest version."
        : normalized.includes("outside")
          ? "This file is outside the included workspace folder and cannot be saved."
          : normalized.includes("binary") || normalized.includes("utf-8")
            ? "This file is not supported for text editing."
            : normalized.includes("too large")
              ? "This file exceeds the 1 MiB editing limit."
              : message;
      setEditorWorkspaces((current) => {
        const workspace = current[workspaceId];
        if (!workspace) return current;
        return { ...current, [workspaceId]: { ...workspace, tabs: workspace.tabs.map((item) => item.id === tabId ? { ...item, isSaving: false, saveError } : item) } };
      });
    } finally {
      savingEditorFilesRef.current.delete(resourceKey);
      if (pendingSave && pendingEditorSavesRef.current.get(resourceKey) === pendingSave) {
        pendingEditorSavesRef.current.delete(resourceKey);
      }
    }
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);
  const saveEditorFileRef = useRef(saveEditorFile);
  saveEditorFileRef.current = saveEditorFile;
  useEffect(() => {
    const timers = autoSaveTimersRef.current;
    if (!settings.autoSave || !isTauri()) {
      for (const entry of timers.values()) if (entry.timer) clearTimeout(entry.timer);
      timers.clear();
      autoSaveQueuedRef.current.clear();
      return;
    }

    const dirtyFiles = new Map<string, { workspaceId: string; tabId: string; path: string; content: string; isSaving: boolean }>();
    for (const [workspaceId, workspace] of Object.entries(editorWorkspaces)) {
      for (const tab of workspace.tabs) {
        if (tab.status !== "ready" || tab.sourceCommitId || tab.view === "diff" || tab.content === null || tab.savedContent === null) continue;
        if (normalizeEditorNewlines(tab.content) === normalizeEditorNewlines(tab.savedContent)) continue;
        dirtyFiles.set(editorOperationKey(workspaceId, tab.id), { workspaceId, tabId: tab.id, path: tab.path, content: tab.content, isSaving: tab.isSaving });
      }
    }

    for (const [key, entry] of timers) {
      if (dirtyFiles.has(key)) continue;
      if (entry.timer) clearTimeout(entry.timer);
      timers.delete(key);
      autoSaveQueuedRef.current.delete(key);
    }
    for (const key of autoSaveQueuedRef.current) if (!dirtyFiles.has(key)) autoSaveQueuedRef.current.delete(key);
    for (const [key, file] of dirtyFiles) {
      const existing = timers.get(key);
      const retryQueued = autoSaveQueuedRef.current.has(key);
      if (retryQueued && file.isSaving) continue;
      if (retryQueued) autoSaveQueuedRef.current.delete(key);
      if (existing?.content === file.content && !retryQueued) continue;
      if (existing?.timer) clearTimeout(existing.timer);
      const entry = { content: file.content, timer: null as ReturnType<typeof setTimeout> | null };
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const resourceKey = editorResourceKey(file.path);
        if (savingEditorFilesRef.current.has(resourceKey)) {
          autoSaveQueuedRef.current.add(key);
          return;
        }
        void saveEditorFileRef.current(file.tabId, file.workspaceId);
      }, 1000);
      timers.set(key, entry);
    }
  }, [editorWorkspaces, settings.autoSave]);
  useEffect(() => {
    // Diff tabs and non-TS tabs never need the TypeScript worker.
    const openTypeScriptTabs = new Set<string>();
    for (const workspace of Object.values(editorWorkspaces)) {
      for (const tab of workspace.tabs) {
        if (tab.view === "diff" || tab.sourceCommitId) continue;
        const language = detectEditorLanguage(tab.path).id;
        if (language === "typescript" || language === "javascript") openTypeScriptTabs.add(tab.id);
      }
    }
    syncOpenTypeScriptTabs(openTypeScriptTabs);
  }, [editorWorkspaces]);
  // Separate from the sync effect: its cleanup runs on every workspace change, which must not cancel a pending release.
  useEffect(() => disposeTypeScriptTabSync, []);
  useEffect(() => () => {
    for (const entry of autoSaveTimersRef.current.values()) if (entry.timer) clearTimeout(entry.timer);
    autoSaveTimersRef.current.clear();
    autoSaveQueuedRef.current.clear();
  }, []);
  const hasUnsavedEditorTabs = useMemo(
    () => Object.values(editorWorkspaces).some((workspace) => workspace.tabs.some((tab) => tab.isSaving || isEditorTabUnsaved(tab))),
    [editorWorkspaces],
  );

  useEffect(() => {
    if (!hasUnsavedEditorTabs) return;
    const blockUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy browsers only show the prompt when returnValue is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", blockUnload);
    return () => window.removeEventListener("beforeunload", blockUnload);
  }, [hasUnsavedEditorTabs]);
  const editorWorkspacesRef = useRef(editorWorkspaces);
  editorWorkspacesRef.current = editorWorkspaces;
  const closeEditorTab = useCallback(async (tabId: string) => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId) return;
    const tab = editorWorkspaces[workspaceId]?.tabs.find((item) => item.id === tabId);
    const name = tab?.name ?? "this file";
    // A tab whose write is still in flight may look clean while the disk is about to change.
    const prompt = tab?.isSaving
      ? `${name} is still saving. Close it anyway? The save will finish in the background.`
      : tab && isEditorTabUnsaved(tab) ? `Discard unsaved changes to ${name}?` : null;
    if (prompt && !(await window.confirm(prompt))) return;
    editorOperationIdsRef.current.delete(editorOperationKey(workspaceId, tabId));
    releaseEditorTabModel(tabId, workspaceId);
    setEditorWorkspaces((current) => {
      const workspace = current[workspaceId];
      if (!workspace) return current;
      return { ...current, [workspaceId]: withoutEditorTabs(workspace, new Set([tabId])) };
    });
  }, [activeTerminalWorkspace?.id, editorWorkspaces]);

  return { openEditorFile, openCommitFileInEditor, updateEditorFileContent, saveEditorFile, closeEditorTab, editorWorkspacesRef };
}
