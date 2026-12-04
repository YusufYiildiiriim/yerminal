import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { FolderContextMenuAction } from "../explorer/FolderContextMenu";
import { openFolderInNewTerminal } from "../terminal/terminalWorkspaceActions";
import { terminalViewKey } from "../terminal/terminalLayoutTree";
import type { TerminalOpenAsk } from "../terminal/terminalOpenTarget";
import type { TerminalSession, TerminalWorkspace } from "../terminal/terminalTypes";
import { joinWorkspacePath } from "./workspaceFolders";

type WorkspaceFileActionsArgs = {
  activeTerminalWorkspace: TerminalWorkspace | undefined;
  setWorkspaceFolderRefresh: Dispatch<SetStateAction<{ root: string; path: string; nonce: number } | null>>;
  showToast: (message: string) => void;
  startTerminal: (showInTabs?: boolean, folder?: string, ask?: TerminalOpenAsk, fixedGroupId?: string) => Promise<TerminalSession | null>;
  setTerminalViews: Dispatch<SetStateAction<Record<string, string | null>>>;
  lastTerminalGroupRef: RefObject<string | null>;
  setActiveMainView: Dispatch<SetStateAction<"code" | "terminals">>;
  removeWorkspaceFolder: (path: string) => void;
};

export function useWorkspaceFileActions({ activeTerminalWorkspace, setWorkspaceFolderRefresh, showToast, startTerminal, setTerminalViews, lastTerminalGroupRef, setActiveMainView, removeWorkspaceFolder }: WorkspaceFileActionsArgs) {
  const createWorkspaceFile = useCallback(async (root: string, parentPath: string, name: string) => {
    if (!isTauri()) {
      showToast("Launch the desktop app to create files.");
      return;
    }
    try {
      await invoke<void>("write_workspace_text_file", { root, path: joinWorkspacePath(parentPath, name), content: "", expectedContent: "" });
      setWorkspaceFolderRefresh({ root, path: parentPath, nonce: Date.now() });
    } catch (reason) {
      showToast(String(reason));
    }
  }, [showToast]);

  const createWorkspaceFolder = useCallback(async (root: string, parentPath: string, name: string) => {
    if (!isTauri()) {
      showToast("Launch the desktop app to create folders.");
      return;
    }
    try {
      await invoke<void>("create_workspace_directory", { root, path: joinWorkspacePath(parentPath, name) });
      setWorkspaceFolderRefresh({ root, path: parentPath, nonce: Date.now() });
    } catch (reason) {
      showToast(String(reason));
    }
  }, [showToast]);

  const openTerminalAt = useCallback((root: string, folderPath: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(root)) return;
    void openFolderInNewTerminal({
      isDesktop: isTauri(),
      folderPath,
      createTerminalAt: (path) => startTerminal(true, path, { folder: false, group: true }),
      activateTerminal: (id) => {
        setTerminalViews((current) => ({ ...current, [terminalViewKey(workspace.id, lastTerminalGroupRef.current ?? workspace.activeGroupId)]: id }));
        setActiveMainView("terminals");
      },
      onDesktopRequired: () => showToast("Install Rust/Cargo and launch the desktop app with npm run tauri dev."),
    }).catch((reason: unknown) => {
      showToast(`Could not open terminal: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, startTerminal, showToast]);

  const revealInFileExplorer = useCallback((root: string, folderPath: string) => {
    const workspace = activeTerminalWorkspace;
    if (!workspace || !workspace.folderPaths.includes(root)) return;
    if (!isTauri()) {
      showToast("Launch the desktop app to reveal folders.");
      return;
    }
    void revealItemInDir(folderPath).catch((reason) => {
      showToast(`Could not reveal folder: ${String(reason)}`);
    });
  }, [activeTerminalWorkspace, showToast]);

  const copyWorkspacePath = useCallback((path: string) => {
    navigator.clipboard.writeText(path).catch(() => {
      showToast("Could not copy the path to the clipboard.");
    });
  }, [showToast]);

  // new-file and new-folder carry the name typed in the inline NewEntryInput (validated there); without a name nothing is created.
  const handleFolderContextAction = useCallback((action: FolderContextMenuAction, target: { root: string; path: string; isWorkspaceRoot: boolean; name?: string }) => {
    switch (action) {
      case "new-file":
        if (target.name) void createWorkspaceFile(target.root, target.path, target.name);
        return;
      case "new-folder":
        if (target.name) void createWorkspaceFolder(target.root, target.path, target.name);
        return;
      case "open-terminal":
        openTerminalAt(target.root, target.path);
        return;
      case "reveal":
        revealInFileExplorer(target.root, target.path);
        return;
      case "copy-path":
        copyWorkspacePath(target.path);
        return;
      case "remove-folder":
        removeWorkspaceFolder(target.path);
        return;
    }
  }, [copyWorkspacePath, createWorkspaceFile, createWorkspaceFolder, openTerminalAt, removeWorkspaceFolder, revealInFileExplorer]);
  return { handleFolderContextAction };
}
