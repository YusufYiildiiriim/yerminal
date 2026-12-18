import { displayPath } from "./displayPath";
import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { askTerminalConfirm } from "./terminalConfirm";
import type { AppSettings } from "../settings/SettingsDialog";
import { applyTerminalGroupChoice, groupTerminalFolder, rememberTerminalFolder, resolveTerminalOpenDefaults, terminalOpenAsk, type TerminalGroupChoice, type TerminalOpenAsk, type TerminalOpenChoice } from "./terminalOpenTarget";
import { nextTerminalName, planRestore, readTerminalSessions, RESTORE_STAGGER_MS, SNAPSHOT_DEBOUNCE_MS, snapshotWorkspaceSessions, writeTerminalSessions, type PersistedTerminalSession, type PersistedTerminalSessions } from "./terminalSessionStore";
import { appendTerminalToLayout, removeTerminalFromGroups } from "./terminalWorkspaceActions";
import { buildTerminalLayout, splitTerminal } from "./terminalLayoutTree";
import type { TerminalExitOptions } from "./TerminalPane";
import type { ShellKind, TerminalSession, TerminalWorkspace } from "./terminalTypes";
import { agentChildrenCloseNote, withAgentsExited } from "../agents/agentTerminals";
import { useAgentTerminals } from "../agents/useAgentTerminals";
import { syncTerminalGroups, updateActiveTerminalGroup, updateTerminalGroup, type TerminalWorkspaceState } from "./terminalWorkspaceState";

/** Resolves after `ms`, so restored terminals start one by one. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

type TerminalSessionsArgs = {
  terminals: TerminalSession[];
  setTerminals: Dispatch<SetStateAction<TerminalSession[]>>;
  terminalsRef: MutableRefObject<TerminalSession[]>;
  terminalWorkspaceState: TerminalWorkspaceState;
  setTerminalWorkspaceState: Dispatch<SetStateAction<TerminalWorkspaceState>>;
  updateTerminalWorkspace: (workspaceId: string, update: (workspace: TerminalWorkspace) => TerminalWorkspace) => void;
  activeTerminalWorkspace: TerminalWorkspace | undefined;
  setTerminalViews: Dispatch<SetStateAction<Record<string, string | null>>>;
  editingTerminalId: string | null;
  setEditingTerminalId: Dispatch<SetStateAction<string | null>>;
  closeTerminalGroup: (groupId: string) => void;
  settings: AppSettings;
  showToast: (message: string) => void;
  dismissToast: () => void;
};

export function useTerminalSessions({ terminals, setTerminals, terminalsRef, terminalWorkspaceState, setTerminalWorkspaceState, updateTerminalWorkspace, activeTerminalWorkspace, setTerminalViews, editingTerminalId, setEditingTerminalId, closeTerminalGroup, settings, showToast, dismissToast }: TerminalSessionsArgs) {
  const activeWorkspaceTerminalIds = activeTerminalWorkspace?.terminalIds ?? [];
  const repoPath = activeTerminalWorkspace?.rootPath ?? "";
  const [terminalNameDraft, setTerminalNameDraft] = useState("");
  const terminalNameInputRef = useRef<HTMLInputElement>(null);
  const initializedWorkspaceIdsRef = useRef(new Set<string>());
  // Open while the folder and group prompt is up (defaults switch off); resolved by the prompt's confirm or cancel.
  const [terminalOpenPrompt, setTerminalOpenPrompt] = useState<{ ask: TerminalOpenAsk; folder: string | null; groupId: string | null } | null>(null);
  const terminalOpenResolveRef = useRef<((choice: TerminalOpenChoice | null) => void) | null>(null);
  const lastTerminalGroupRef = useRef<string | null>(null);
  // Terminals restored at startup that could not start at all are dropped (the others keep the exited state).
  const restoredTerminalIdsRef = useRef(new Set<string>());
  const showToastRef = useRef<(message: string) => void>(() => {});
  // Drops a closed terminal from the rows, its group and the views; shared by the user's close and agent_close.
  const forgetTerminal = useCallback((id: string) => {
    terminalsRef.current = terminalsRef.current.filter((item) => item.id !== id);
    setTerminals((current) => current.filter((item) => item.id !== id));
    setEditingTerminalId((current) => current === id ? null : current);
    setTerminalWorkspaceState((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => {
        if (!workspace.terminalIds.includes(id)) return workspace;
        const next = removeTerminalFromGroups({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, id);
        return syncTerminalGroups(workspace, next.groups, next.activeGroupId);
      }),
    }));
    setTerminalViews((current) => Object.fromEntries(Object.entries(current).map(([workspaceId, selectedId]) => [workspaceId, selectedId === id ? null : selectedId])));
  }, []);
  useAgentTerminals({ terminalsRef, setTerminals, setTerminalWorkspaceState, terminalWorkspaceState, forgetTerminal });
  const handleTerminalExit = useCallback((id: string, options?: TerminalExitOptions) => {
    if (options?.startFailed && restoredTerminalIdsRef.current.has(id)) {
      restoredTerminalIdsRef.current.delete(id);
      setTerminals((current) => current.filter((terminal) => terminal.id !== id));
      setTerminalWorkspaceState((current) => ({
        ...current,
        workspaces: current.workspaces.map((workspace) => {
          if (!workspace.terminalIds.includes(id)) return workspace;
          const next = removeTerminalFromGroups({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, id);
          return syncTerminalGroups(workspace, next.groups, next.activeGroupId);
        }),
      }));
      showToastRef.current("A restored terminal could not start and was removed.");
      return;
    }
    setTerminals((current) => current.map((terminal) => terminal.id === id ? { ...terminal, exited: true, shellLabel: terminal.exited ? terminal.shellLabel : `${terminal.shellLabel} · exited` } : terminal));
  }, []);

  // PTYs outlive their workspace view, so observe exits at the app level.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<string>("terminal-exited", ({ payload }) => handleTerminalExit(payload)).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    }).catch((error: unknown) => console.warn("Could not listen for terminal exits:", error));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleTerminalExit]);
  useEffect(() => {
    if (editingTerminalId) {
      terminalNameInputRef.current?.focus();
      terminalNameInputRef.current?.select();
    }
  }, [editingTerminalId]);
  const createTerminal = useCallback(async (showInTabs = true, workingDirectory?: string, nameOverride?: string, options: { startCommand?: string; focusOnStart?: boolean } = {}): Promise<TerminalSession | null> => {
    dismissToast();
    if (!isTauri()) {
      showToast("Install Rust/Cargo and launch the desktop app with npm run tauri dev.");
      return null;
    }
    try {
      const shell: ShellKind = navigator.userAgent.includes("Windows") ? "powershell" : "bash";
      const id = crypto.randomUUID();
      const terminal: TerminalSession = {
        id,
        exited: false,
        openedAt: Date.now(),
        name: nameOverride ?? (activeWorkspaceTerminalIds.length === 0 ? (shell === "powershell" ? "PowerShell" : shell) : nextTerminalName(terminals.filter((item) => activeWorkspaceTerminalIds.includes(item.id)).map((item) => item.name), activeWorkspaceTerminalIds.length + 1)),
        shell,
        shellLabel: shell === "powershell" ? "PowerShell" : shell,
        workingDirectory: displayPath(workingDirectory ?? (repoPath || null)),
        ...(options.startCommand ? { startCommand: options.startCommand } : {}),
        ...(options.focusOnStart === false ? { focusOnStart: false } : {}),
      };
      setTerminals((current) => [...current, terminal]);
      if (activeTerminalWorkspace) updateTerminalWorkspace(activeTerminalWorkspace.id, (workspace) => updateActiveTerminalGroup(workspace, (group) => ({
        ...group,
        terminalIds: [...group.terminalIds, id],
        activeTerminalId: id,
        layout: showInTabs && group.terminalIds.length > 0 ? (workingDirectory ? appendTerminalToLayout(group.layout ?? buildTerminalLayout(group.terminalIds), id) : buildTerminalLayout([...group.terminalIds, id])) : group.layout,
      })));
      return terminal;
    } catch (reason) {
      showToast(String(reason));
      return null;
    }
  }, [activeTerminalWorkspace, activeWorkspaceTerminalIds.length, dismissToast, repoPath, showToast, terminals, updateTerminalWorkspace]);

  /** Folder and group for a new terminal. With defaults on nothing is asked; otherwise the prompt answers, and cancel gives null. */
  const chooseTerminalTarget = useCallback((folder: string | undefined, ask: TerminalOpenAsk, fixedGroupId?: string): Promise<TerminalOpenChoice | null> => {
    const workspace = activeTerminalWorkspace;
    const fixedFolder = folder ?? null;
    if (settings.terminalUseDefaults === true) {
      const defaults = resolveTerminalOpenDefaults(settings, workspace?.groups ?? []);
      return Promise.resolve({ folder: fixedFolder ?? defaults.folder, group: ask.group ? defaults.group : null });
    }
    if (!workspace) return Promise.resolve({ folder: fixedFolder, group: null });
    terminalOpenResolveRef.current?.(null);
    return new Promise((resolve) => {
      terminalOpenResolveRef.current = (choice) => resolve(choice === null ? null : { folder: ask.folder ? choice.folder : fixedFolder, group: choice.group, name: choice.name, command: choice.command, focus: choice.focus });
      setTerminalOpenPrompt({ ask, folder: fixedFolder, groupId: fixedGroupId ?? null });
    });
  }, [activeTerminalWorkspace, settings]);

  /** The name a terminal gets when none is typed: "PowerShell"/"bash" in an empty group, else the next free "Terminal N". */
  // Names are kept unique across the open terminals, so two groups never show the same label.
  const automaticTerminalName = (groupTerminalIds: readonly string[]): string => {
    const takenNames = terminalsRef.current.map((terminal) => terminal.name);
    const shellLabel = navigator.userAgent.includes("Windows") ? "PowerShell" : "bash";
    if (groupTerminalIds.length === 0) return takenNames.some((name) => name.toLocaleLowerCase() === shellLabel.toLocaleLowerCase()) ? nextTerminalName(takenNames, 1) : shellLabel;
    return nextTerminalName(takenNames, groupTerminalIds.length + 1);
  };

  const finishTerminalOpenPrompt = useCallback((choice: TerminalOpenChoice | null) => {
    const resolve = terminalOpenResolveRef.current;
    terminalOpenResolveRef.current = null;
    setTerminalOpenPrompt(null);
    resolve?.(choice);
  }, []);

  const browseTerminalFolder = useCallback(async (): Promise<string | null> => {
    try {
      const selection = await open({ directory: true, multiple: false, title: "Terminal Folder" });
      return typeof selection === "string" ? selection : null;
    } catch (reason) {
      showToast(String(reason));
      return null;
    }
  }, [showToast]);

  /** Every entry point that opens a terminal goes through here: defaults or prompt, then the group, then the terminal. */
  const startTerminal = useCallback(async (showInTabs = true, folder?: string, ask: TerminalOpenAsk = { folder: true, group: true }, fixedGroupId?: string): Promise<TerminalSession | null> => {
    const workspace = activeTerminalWorkspace;
    const choice = await chooseTerminalTarget(folder, ask, fixedGroupId);
    if (!choice) return null;
    // A group the entry point already knows (its row or the header) wins over the group choice.
    const groupChoice: TerminalGroupChoice | null = fixedGroupId ? { kind: "existing", id: fixedGroupId } : choice.group;
    if (workspace) lastTerminalGroupRef.current = workspace.activeGroupId;
    let targetTerminalIds = workspace?.groups.find((group) => group.id === workspace.activeGroupId)?.terminalIds ?? [];
    if (workspace && groupChoice) {
      const next = applyTerminalGroupChoice({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, groupChoice);
      lastTerminalGroupRef.current = next.activeGroupId;
      targetTerminalIds = next.groups.find((group) => group.id === next.activeGroupId)?.terminalIds ?? [];
      updateTerminalWorkspace(workspace.id, (current) => syncTerminalGroups(current, next.groups, next.activeGroupId));
    }
    // The typed name wins; otherwise the automatic name is worked out for the group the terminal actually lands in.
    const created = await createTerminal(showInTabs, choice.folder ?? undefined, choice.name ?? automaticTerminalName(targetTerminalIds), { startCommand: choice.command, focusOnStart: choice.focus });
    if (created && choice.folder) rememberTerminalFolder(choice.folder);
    return created;
  }, [activeTerminalWorkspace, chooseTerminalTarget, createTerminal, updateTerminalWorkspace]);
  // Startup restore: each saved terminal starts again in its folder, group and name. No folder or group
  // question is asked, and the automatic first terminal does not run for a workspace that has saved terminals.
  const restorePlannedRef = useRef<Set<string> | null>(null);
  const restorePendingRef = useRef(new Set<string>());
  const restoreDoneRef = useRef(false);
  useEffect(() => {
    showToastRef.current = showToast;
    if (restorePlannedRef.current !== null) return;
    const planned = new Map<string, { rootPath: string; items: PersistedTerminalSession[] }>();
    const restoreOn = isTauri() && settings.terminalRestoreOnStartup !== false;
    if (restoreOn) {
      const saved = readTerminalSessions();
      for (const workspace of terminalWorkspaceState.workspaces) {
        const list = saved.workspaces[workspace.id] ?? [];
        if (list.length === 0) continue;
        planned.set(workspace.id, { rootPath: workspace.rootPath, items: planRestore(list, workspace.groups.map((group) => group.id), workspace.activeGroupId) });
      }
    }
    restorePlannedRef.current = new Set(planned.keys());
    restorePendingRef.current = new Set(planned.keys());
    if (planned.size === 0) {
      restoreDoneRef.current = true;
      return;
    }
    const restoreOne = async (workspaceId: string, rootPath: string, item: PersistedTerminalSession): Promise<boolean> => {
      let directory: string | null = item.workingDirectory ?? (rootPath || null);
      let fellBack = false;
      if (item.workingDirectory) {
        try {
          await invoke("check_terminal_directory", { path: item.workingDirectory });
        } catch {
          directory = rootPath || null;
          fellBack = true;
        }
      }
      const shell: ShellKind = item.shell === "bash" || item.shell === "zsh" ? item.shell : "powershell";
      const id = crypto.randomUUID();
      restoredTerminalIdsRef.current.add(id);
      setTerminals((current) => [...current, { id, exited: false, name: item.name, shell, shellLabel: shell === "powershell" ? "PowerShell" : shell, workingDirectory: directory }]);
      updateTerminalWorkspace(workspaceId, (workspace) => {
        const group = workspace.groups.find((candidate) => candidate.id === item.groupId) ?? workspace.groups.find((candidate) => candidate.id === workspace.activeGroupId) ?? workspace.groups[0];
        if (!group) return workspace;
        return updateTerminalGroup(workspace, group.id, (current) => {
          const terminalIds = [...current.terminalIds, id];
          return { ...current, terminalIds, activeTerminalId: item.active || current.activeTerminalId === null ? id : current.activeTerminalId, layout: buildTerminalLayout(terminalIds) };
        });
      });
      return fellBack;
    };
    void (async () => {
      let fellBackCount = 0;
      for (const [workspaceId, { rootPath, items }] of planned) {
        for (const item of items) {
          await wait(RESTORE_STAGGER_MS);
          if (await restoreOne(workspaceId, rootPath, item)) fellBackCount += 1;
        }
        restorePendingRef.current.delete(workspaceId);
      }
      restoreDoneRef.current = true;
      if (fellBackCount > 0) {
        showToastRef.current(`${fellBackCount === 1 ? "A saved folder no longer exists" : `${fellBackCount} saved folders no longer exist`}; those terminals opened in the workspace root.`);
      }
    })();
    // restoreOne reads only the state setters and the refs above, so the effect runs once per app start.
  }, [settings.terminalRestoreOnStartup, terminalWorkspaceState.workspaces, showToast, updateTerminalWorkspace]);

  // Saves the open terminals (names, groups, order, folders, active) after each change, debounced.
  // Nothing is written before the startup restore has finished, so a half-started list cannot replace the saved one.
  useEffect(() => {
    if (!isTauri() || settings.terminalRestoreOnStartup === false) return;
    const timer = window.setTimeout(() => {
      if (!restoreDoneRef.current) return;
      const workspaces: PersistedTerminalSessions["workspaces"] = {};
      for (const workspace of terminalWorkspaceState.workspaces) {
        workspaces[workspace.id] = snapshotWorkspaceSessions(
          workspace.groups.map((group) => ({ id: group.id, terminalIds: group.terminalIds, activeTerminalId: group.activeTerminalId })),
          withAgentsExited(terminals).map((terminal) => ({ id: terminal.id, name: terminal.name, shell: terminal.shell, workingDirectory: terminal.workingDirectory, exited: terminal.exited })),
        );
      }
      writeTerminalSessions({ workspaces });
    }, SNAPSHOT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [terminals, terminalWorkspaceState, settings.terminalRestoreOnStartup]);

  useEffect(() => {
    const workspaceId = activeTerminalWorkspace?.id;
    if (!workspaceId || activeWorkspaceTerminalIds.length > 0 || initializedWorkspaceIdsRef.current.has(workspaceId)) return;
    if (restorePlannedRef.current?.has(workspaceId)) return;
    // An empty workspace (no folders) is the welcome screen: it starts no terminal and opens no prompt.
    if (activeTerminalWorkspace?.folderPaths.length === 0) return;
    initializedWorkspaceIdsRef.current.add(workspaceId);
    void startTerminal();
  }, [activeTerminalWorkspace?.id, activeWorkspaceTerminalIds.length, startTerminal]);
  const pendingTerminalCloseIdsRef = useRef(new Set<string>());
  const closeTerminal = useCallback(async (id: string, skipConfirm = false) => {
    if (pendingTerminalCloseIdsRef.current.has(id)) return;
    const terminal = terminalsRef.current.find((item) => item.id === id);
    if (!terminal) return;
    pendingTerminalCloseIdsRef.current.add(id);
    const inTauri = isTauri();
    try {
      if (inTauri && !terminal.exited && !skipConfirm) {
        const confirmed = await askTerminalConfirm({
          title: "Close terminal session?",
          message: `"${terminal.name}" is a live terminal session. Running processes in this terminal may be interrupted.${agentChildrenCloseNote(terminalsRef.current, id)}`,
          confirmLabel: "Close terminal",
        });
        if (!confirmed) return;
      }
      if (!terminalsRef.current.some((item) => item.id === id)) return;
      if (inTauri) {
        try { await invoke("close_terminal", { sessionId: id }); }
        catch (reason) { showToast(String(reason)); return; }
      }
      forgetTerminal(id);
    } finally {
      pendingTerminalCloseIdsRef.current.delete(id);
    }
  }, [forgetTerminal, showToast]);

  // Deleting a group closes every terminal inside it (after one confirmation) and then removes the group.
  const deleteTerminalGroup = useCallback(async (groupId: string) => {
    const workspace = activeTerminalWorkspace;
    const group = workspace?.groups.find((item) => item.id === groupId);
    if (!workspace || !group || workspace.groups.length <= 1) return;
    const count = group.terminalIds.length;
    const message = count === 0 ? "The group is empty." : `This closes its ${count} terminal${count === 1 ? "" : "s"}. Running processes may be interrupted.`;
    const confirmed = await askTerminalConfirm({ title: `Delete group "${group.name}"?`, message, confirmLabel: "Delete group" });
    if (!confirmed) return;
    for (const id of group.terminalIds) await closeTerminal(id, true);
    closeTerminalGroup(groupId);
  }, [activeTerminalWorkspace, closeTerminal, closeTerminalGroup]);
  const splitActiveTerminal = useCallback(async (direction: "horizontal" | "vertical", terminalId?: string) => {
    const workspace = activeTerminalWorkspace;
    const activeId = terminalId ?? workspace?.activeTerminalId;
    if (!workspace || !activeId) return;
    // A split stays in the group of the terminal it splits, so the prompt asks only for the folder.
    const created = await startTerminal(false, undefined, { folder: true, group: false });
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => {
      const group = current.groups.find((item) => item.id === current.activeGroupId);
      if (!group) return current;
      const existingIds = group.terminalIds.filter((id) => id !== created.id);
      const root = group.layout ?? buildTerminalLayout(existingIds);
      return updateTerminalGroup(current, group.id, (active) => ({ ...active, layout: splitTerminal(root, activeId, created.id, direction) }));
    });
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // A terminal for one group that the entry point already knows: with defaults off only the folder is asked (#44).
  const addTerminalToGroup = useCallback(async (groupId: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) return;
    const created = await startTerminal(false, undefined, terminalOpenAsk("folderOnly"), groupId);
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (group) => ({ ...group, layout: buildTerminalLayout(group.terminalIds) })));
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // A group row's own +: a terminal straight into that group, in the group's folder (its last terminal's folder, else the
  // workspace root). No prompt is asked, and the group becomes the active one first.
  const addTerminalToGroupDirectly = useCallback(async (groupId: string) => {
    const workspace = activeTerminalWorkspace;
    const group = workspace?.groups.find((item) => item.id === groupId);
    if (!workspace || !group) return;
    const folder = groupTerminalFolder(group.terminalIds, terminalsRef.current, workspace.rootPath || workspace.folderPaths[0]);
    const next = applyTerminalGroupChoice({ groups: workspace.groups, activeGroupId: workspace.activeGroupId }, { kind: "existing", id: groupId });
    updateTerminalWorkspace(workspace.id, (current) => syncTerminalGroups(current, next.groups, next.activeGroupId));
    const created = await createTerminal(false, folder ?? undefined, automaticTerminalName(group.terminalIds));
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (active) => ({ ...active, layout: buildTerminalLayout(active.terminalIds) })));
  }, [activeTerminalWorkspace, createTerminal, terminalsRef, updateTerminalWorkspace]);

  // The general header button: no group is known, so with defaults off the prompt asks the group and the folder.
  const addTerminalToWorkspace = useCallback(async () => {
    const workspace = activeTerminalWorkspace;
    if (!workspace) {
      await startTerminal();
      return;
    }
    const created = await startTerminal(false, undefined, terminalOpenAsk("pickGroupAndFolder"));
    if (!created) return;
    updateTerminalWorkspace(workspace.id, (current) => updateActiveTerminalGroup(current, (group) => ({ ...group, layout: buildTerminalLayout(group.terminalIds) })));
  }, [activeTerminalWorkspace, startTerminal, updateTerminalWorkspace]);

  // The empty group's New Terminal button: its group is the active one, so with defaults off only the folder is asked.
  const addTerminalToActiveGroup = useCallback(async () => {
    const workspace = activeTerminalWorkspace;
    if (workspace && settings.terminalUseDefaults !== true) {
      await addTerminalToGroup(workspace.activeGroupId);
      return;
    }
    await addTerminalToWorkspace();
  }, [activeTerminalWorkspace, addTerminalToGroup, addTerminalToWorkspace, settings.terminalUseDefaults]);
  // Renames a terminal from its sidebar row. It writes the same terminal name the pane rename saves, so the name persists the same way.
  const renameTerminalName = useCallback((terminalId: string, name: string) => {
    setTerminals((current) => current.map((terminal) => terminal.id === terminalId ? { ...terminal, name } : terminal));
  }, []);
  const beginRenameTerminal = useCallback((terminal: TerminalSession) => {
    setEditingTerminalId(terminal.id);
    setTerminalNameDraft(terminal.name);
  }, []);

  const saveTerminalName = useCallback(() => {
    if (!editingTerminalId) return;
    const name = terminalNameDraft.trim();
    if (name) setTerminals((current) => current.map((terminal) => terminal.id === editingTerminalId ? { ...terminal, name } : terminal));
    setEditingTerminalId(null);
  }, [editingTerminalId, terminalNameDraft]);

  const cancelTerminalRename = useCallback(() => setEditingTerminalId(null), []);

  return {
    handleTerminalExit, terminalOpenPrompt, finishTerminalOpenPrompt, browseTerminalFolder, automaticTerminalName, startTerminal, lastTerminalGroupRef,
    closeTerminal, deleteTerminalGroup, splitActiveTerminal, addTerminalToGroup, addTerminalToGroupDirectly, addTerminalToWorkspace, addTerminalToActiveGroup,
    renameTerminalName, beginRenameTerminal, saveTerminalName, cancelTerminalRename, terminalNameDraft, setTerminalNameDraft, terminalNameInputRef,
  };
}
