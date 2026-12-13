import type { TerminalGroup } from "./terminalWorkspaceActions";
export type ShellKind = "powershell" | "bash" | "zsh";
export type TerminalSession = { id: string; name: string; shell: ShellKind; shellLabel: string; profileId?: string; workingDirectory: string | null; exited: boolean; startCommand?: string; focusOnStart?: boolean; /** When the terminal was started (ms), for the close dialog's elapsed time. */ openedAt?: number };
export type LayoutNode = { type: "terminal"; sessionId: string } | { type: "split"; id: string; direction: "horizontal" | "vertical"; ratio: number; children: [LayoutNode, LayoutNode] };
export type TerminalWorkspace = { id: string; name: string; rootPath: string; folderPaths: string[]; terminalIds: string[]; activeTerminalId: string | null; layout: LayoutNode | null; groups: TerminalGroup[]; activeGroupId: string; /** Set when the workspace is activated; absent in data saved before the open dialog. */ lastUsedAt?: number };
