import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { chooseGroupAction, chooseWorkspaceAction } from "./shellMenus";

function openEditorTool() {
  fireEvent.click(screen.getByRole("tab", { name: "Editor" }));
}

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  open: vi.fn(),
  listen: vi.fn(async (_event: string, _handler: (event: { payload: unknown }) => void) => () => {}),
  eventHandlers: new Map<string, (event: { payload: unknown }) => void>(),
  onFocusChanged: vi.fn(async () => () => {}),
  onCloseRequested: vi.fn(),
  unlistenCloseRequested: vi.fn(),
  destroy: vi.fn(async () => {}),
  closeRequestedHandler: null as null | ((event: { preventDefault: () => void }) => unknown),
  terminalExitHandlers: new Map<string, (sessionId: string) => void>(),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke, isTauri: tauriMocks.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: tauriMocks.onFocusChanged, onCloseRequested: tauriMocks.onCloseRequested, destroy: tauriMocks.destroy }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauriMocks.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocks.openUrl, revealItemInDir: tauriMocks.revealItemInDir }));
vi.mock("../src/features/terminal/TerminalPane", () => ({ default: ({ sessionId, onExit }: { sessionId: string; onExit: (sessionId: string) => void }) => { tauriMocks.terminalExitHandlers.set(sessionId, onExit); return <div aria-label="Terminal session" />; } }));

type InvokeArgs = Record<string, unknown>;
const rootPath = "C:\\repo";
const invokeMock = tauriMocks.invoke;
const openMock = tauriMocks.open;

function seedWorkspace(settings: Record<string, unknown> = {}) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
    activeId: "workspace-1",
  }));
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true, ...settings }));
}

function seedTwoWorkspaces(settings: Record<string, unknown> = {}) {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [
      { id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] },
      { id: "workspace-2", name: "Workspace 2", rootPath, folderPaths: [rootPath] },
    ],
    activeId: "workspace-1",
  }));
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true, ...settings }));
}

function writeCalls() {
  return invokeMock.mock.calls.filter(([command]) => command === "write_workspace_text_file");
}

async function openNotesAndEdit(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(await screen.findByRole("button", { name: /notes/ }));
  const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
  await user.clear(editor);
  await user.type(editor, text);
  return editor;
}

function entriesFor(path: unknown) {
  if (path === rootPath) return [
    { name: "src", path: `${rootPath}\\src`, isDir: true, size: null, extension: null },
    { name: "notes.txt", path: `${rootPath}\\notes.txt`, isDir: false, size: 20, extension: "txt" },
    { name: "large.txt", path: `${rootPath}\\large.txt`, isDir: false, size: 1024 * 1024 + 1, extension: "txt" },
  ];
  if (path === `${rootPath}\\src`) return [
    { name: "main.ts", path: `${rootPath}\\src\\main.ts`, isDir: false, size: 12, extension: "ts" },
  ];
  return [];
}

function defaultInvokeResult(command: string, args?: InvokeArgs): unknown {
  switch (command) {
    case "list_workspace_directory": return entriesFor(args?.path);
    case "git_repository_info": return { root: args?.path ?? rootPath, branch: "main", state: "clean" };
    case "git_status": return [{ path: "notes.txt", kind: "modified", staged: false, unstaged: true }];
    case "read_workspace_text_file": return "disk baseline";
    case "git_diff": return ["diff --git a/notes.txt b/notes.txt", "--- a/notes.txt", "+++ b/notes.txt", "@@ -1 +1 @@", "-old", "+new"].join("\n");
    default: return undefined;
  }
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => defaultInvokeResult(command, args));
  tauriMocks.isTauri.mockReturnValue(true);
  tauriMocks.listen.mockReset();
  tauriMocks.eventHandlers.clear();
  tauriMocks.listen.mockImplementation(async (event, handler) => {
    tauriMocks.eventHandlers.set(event, handler);
    return () => { if (tauriMocks.eventHandlers.get(event) === handler) tauriMocks.eventHandlers.delete(event); };
  });
  tauriMocks.onFocusChanged.mockReset();
  tauriMocks.onFocusChanged.mockImplementation(async () => () => {});
  tauriMocks.closeRequestedHandler = null;
  tauriMocks.terminalExitHandlers.clear();
  tauriMocks.unlistenCloseRequested.mockReset();
  tauriMocks.destroy.mockReset();
  tauriMocks.destroy.mockResolvedValue(undefined);
  tauriMocks.onCloseRequested.mockReset();
  tauriMocks.onCloseRequested.mockImplementation(async (handler: (event: { preventDefault: () => void }) => unknown) => {
    tauriMocks.closeRequestedHandler = handler;
    return tauriMocks.unlistenCloseRequested;
  });
  openMock.mockReset();
  openMock.mockResolvedValue([rootPath]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("App user flows", () => {
  it("adds a folder, re-reads nested directories on collapse/expand, and removes the folder", async () => {
    const user = userEvent.setup();
    render(<App />);
    openEditorTool();

    await user.click(screen.getByRole("button", { name: "Add Folder" }));
    expect(await screen.findByRole("button", { name: "Expand src" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expand src" }));
    expect(await screen.findByRole("button", { name: /main/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Collapse src" }));
    await user.click(screen.getByRole("button", { name: "Expand src" }));
    await waitFor(() => expect(invokeMock.mock.calls.filter(([command, args]) => command === "list_workspace_directory" && args?.path === `${rootPath}\\src`)).toHaveLength(2));

    await user.click(screen.getByRole("button", { name: "Remove repo from this workspace" }));
    expect(await screen.findByText("No folders in this workspace")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces[0].folderPaths).toEqual([]);
  });

  it("saves with the on-disk baseline and keeps edits when a stale write is rejected", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "write_workspace_text_file") throw new Error("File changed on disk since it was opened");
      return defaultInvokeResult(command, args);
    });
    render(<App />);
    openEditorTool();

    await user.click(await screen.findByRole("button", { name: /notes/ }));
    const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
    await user.clear(editor);
    await user.type(editor, "my unsaved change");
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    expect(await screen.findByText(/The file changed on disk/)).toBeInTheDocument();
    expect(editor).toHaveValue("my unsaved change");
    expect(invokeMock).toHaveBeenCalledWith("write_workspace_text_file", {
      root: rootPath,
      path: `${rootPath}\\notes.txt`,
      content: "my unsaved change",
      expectedContent: "disk baseline",
    });
  });

  it("auto-saves a dirty workspace file after the debounce interval", async () => {
    const user = userEvent.setup();
    seedWorkspace({ autoSave: true });
    render(<App />);
    openEditorTool();

    await user.click(await screen.findByRole("button", { name: /notes/ }));
    const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
    await user.clear(editor);
    await user.type(editor, "saved automatically");

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("write_workspace_text_file", {
      root: rootPath,
      path: `${rootPath}\\notes.txt`,
      content: "saved automatically",
      expectedContent: "disk baseline",
    }), { timeout: 2500 });
    expect(await screen.findByText("All changes saved")).toBeInTheDocument();
  });

  it("persists the interface size across restarts without changing the editor font size", async () => {
    const user = userEvent.setup();
    seedWorkspace({ editorFontSize: 14 });
    const first = render(<App />);

    await user.click(screen.getByRole("button", { name: "Help & Settings" }));
    await user.click(within(screen.getByRole("group", { name: "Interface size" })).getByRole("button", { name: "Large" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}").interfaceSize).toBe("large"));
    expect(document.documentElement.style.getPropertyValue("--ui-scale")).toBe("1.1");
    expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("14px");
    first.unmount();

    render(<App />);
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--ui-scale")).toBe("1.1"));
    expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("14px");
  });

  it("persists the selected theme and enforces the 1 MiB diff limit", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Help & Settings" }));
    await user.click(screen.getByRole("button", { name: /Foundry/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}").theme).toBe("foundry"));
    expect(document.documentElement).toHaveAttribute("data-theme", "foundry");

    await user.click(screen.getByRole("button", { name: "Close settings" }));
    await user.click(screen.getByRole("button", { name: "Git" }));
    await waitFor(() => expect(invokeMock.mock.calls.some(([command]) => command === "git_status")).toBe(true));
    await user.click(await screen.findByRole("button", { name: /M.*notes.*U/ }));
    const diffRegion = await screen.findByRole("region", { name: "File diff" });
    expect(diffRegion.parentElement).toHaveClass("is-diff");
    expect(await within(diffRegion).findByText("new")).toBeInTheDocument();
    expect(within(diffRegion).queryByText("@@ -1 +1 @@")).not.toBeInTheDocument();
    const changeRow = within(diffRegion).getByLabelText("previous removed line").closest("[role=row]") as HTMLElement;
    expect(changeRow).toHaveClass("has-removed", "has-added");
    expect(within(changeRow).getByLabelText("previous removed line")).toHaveTextContent("old");
    expect(within(changeRow).getByLabelText("current added line")).toHaveTextContent("new");
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_diff") return "x".repeat(1024 * 1024 + 1);
      return defaultInvokeResult(command, args);
    });
    await user.click(screen.getByRole("button", { name: /M.*notes.*U/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This diff exceeds the 1 MiB preview limit.");
  });

  it("shows the friendly diff limit message when the backend rejects an oversized patch", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    await waitFor(() => expect(invokeMock.mock.calls.some(([command]) => command === "git_status")).toBe(true));
    await user.click(await screen.findByRole("button", { name: /M.*notes.*U/ }));
    await screen.findByRole("region", { name: "File diff" });
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_diff") throw "Diff is too large to preview (maximum 1 MiB)";
      return defaultInvokeResult(command, args);
    });
    await user.click(screen.getByRole("button", { name: /M.*notes.*U/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This diff exceeds the 1 MiB preview limit.");
    expect(screen.queryByText(/Diff is too large to preview/)).not.toBeInTheDocument();
  });

  it("opens a change from the second repository with that repository's root, not the active workspace root", async () => {
    const user = userEvent.setup();
    const otherRoot = "C:\Projects\other-repo";
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath, otherRoot] }],
      activeId: "workspace-1",
    }));
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({}));
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_status") return args?.path === otherRoot ? [{ path: "journal.md", kind: "modified", staged: false, unstaged: true }] : [];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    await user.click(await screen.findByRole("button", { name: /M.*journal.*U/ }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("git_diff", expect.objectContaining({ path: otherRoot })));
    expect(invokeMock).not.toHaveBeenCalledWith("git_diff", expect.objectContaining({ path: rootPath, filePath: "journal.md" }));
  });

  it("shows the merge banner and conflicted files in Git Changes and opens a conflicted file in the editor", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_repository_info") return { root: args?.path ?? rootPath, branch: "main", state: "merge in progress" };
      if (command === "git_status") return [{ path: "src/a.txt", kind: "conflicted", staged: false, unstaged: false }];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    const banner = await screen.findByRole("region", { name: "Merge in progress" });
    expect(within(banner).getByText("1 conflict to resolve")).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Commit merge" })).toBeDisabled();
    await user.click(within(banner).getByRole("button", { name: "Open src/a.txt" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("read_workspace_text_file", expect.objectContaining({ path: `${rootPath.replace(/[\/]+$/, "")}/src/a.txt` })));
  });

  it("lists commits ahead of the upstream in Git Changes and opens a picked file's commit diff", async () => {
    const user = userEvent.setup();
    const sha = "c".repeat(40);
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_outgoing_commits") return [{ id: sha, shortId: "cccccccc", message: "Local change", author: "Yusuf", timestamp: 1700000000, parents: [], branches: [] }];
      if (command === "git_commit_files") return [{ path: "notes.txt", kind: "modified" }];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    const region = await screen.findByRole("region", { name: "Outgoing commits" });
    await user.click(within(region).getByRole("button", { name: /Local change/ }));
    await user.click(await within(region).findByRole("button", { name: "notes.txt" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith(expect.stringMatching(/^git_commit_file_(diff|versions)$/), expect.objectContaining({ commitId: sha, filePath: "notes.txt" })));
  });

  it("shows History in Git Changes even with no outgoing commits and opens a pushed commit's file", async () => {
    const user = userEvent.setup();
    const sha = "d".repeat(40);
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_outgoing_commits") return [];
      if (command === "git_pushed_history") return { upstream: "origin/main", commits: [{ id: sha, shortId: "dddddddd", message: "Pushed change", author: "Test User", timestamp: 1700000000, parents: [], branches: [] }] };
      if (command === "git_commit_files") return [{ path: "old.txt", kind: "modified" }];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    const history = await screen.findByRole("region", { name: "History" });
    expect(screen.queryByRole("region", { name: "Outgoing commits" })).not.toBeInTheDocument();
    await user.click(within(history).getByRole("button", { name: /^History/ }));
    await user.click(await within(history).findByText("Pushed change"));
    await user.click(await within(history).findByRole("button", { name: "old.txt" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith(expect.stringMatching(/^git_commit_file_(diff|versions)$/), expect.objectContaining({ commitId: sha, filePath: "old.txt" })));
  });

  it("renders the commit button label as its own element so it can truncate in a narrow rail", async () => {
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_status") return [{ path: "notes.txt", kind: "modified", staged: true, unstaged: false }];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Git" }));
    await waitFor(() => expect(document.querySelector(".git-commit-button .git-commit-label")).toHaveTextContent("Commit staged"));
  });

  it("groups Git Changes by folder in tree view, remembers the choice, and stages a whole folder", async () => {
    const user = userEvent.setup();
    localStorage.removeItem("yerminal.git-change-view");
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_status") return [
        { path: "src/ui/a.tsx", kind: "modified", staged: false, unstaged: true },
        { path: "src/ui/b.tsx", kind: "modified", staged: false, unstaged: true },
        { path: "README.md", kind: "modified", staged: false, unstaged: true },
      ];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    expect(await screen.findByText("src/ui/a.tsx")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More git actions" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Tree view" }));
    expect(screen.queryByText("src/ui/a.tsx")).not.toBeInTheDocument();
    const folder = screen.getByRole("button", { name: "Collapse folder src/ui" });
    expect(screen.getByText("a.tsx")).toBeInTheDocument();
    expect(localStorage.getItem("yerminal.git-change-view")).toBe("tree");

    await user.click(screen.getByRole("button", { name: "Stage all changes in src/ui" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("git_stage_paths", { path: expect.any(String), filePaths: expect.arrayContaining(["src/ui/a.tsx", "src/ui/b.tsx"]) }));
    expect(invokeMock).not.toHaveBeenCalledWith("git_stage_file", expect.objectContaining({ filePath: "src/ui/a.tsx" }));

    await user.click(folder);
    expect(screen.queryByText("a.tsx")).not.toBeInTheDocument();
    localStorage.removeItem("yerminal.git-change-view");
  });
});

describe("Auto-save", () => {
  const AUTO_SAVE_DELAY = 1000;

  function setupFakeTimers() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  }

  async function advance(ms: number) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  it("restarts the debounce while typing and writes once with the final content", async () => {
    const user = setupFakeTimers();
    seedWorkspace({ autoSave: true });
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "abc");
    await advance(AUTO_SAVE_DELAY - 200);
    expect(writeCalls()).toHaveLength(0);
    await user.type(editor, "d");
    await advance(AUTO_SAVE_DELAY - 200);
    expect(writeCalls()).toHaveLength(0);

    await advance(400);
    expect(writeCalls()).toHaveLength(1);
    expect(writeCalls()[0][1]).toMatchObject({ content: "abcd", expectedContent: "disk baseline" });
    await advance(AUTO_SAVE_DELAY * 2);
    expect(writeCalls()).toHaveLength(1);
  });

  it("queues an edit made during an in-flight save and saves it afterwards against the new baseline", async () => {
    const user = setupFakeTimers();
    seedWorkspace({ autoSave: true });
    const writes: Array<() => void> = [];
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "write_workspace_text_file") return new Promise<void>((resolve) => writes.push(resolve));
      return defaultInvokeResult(command, args);
    });
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "first");
    await advance(AUTO_SAVE_DELAY + 100);
    expect(writeCalls()).toHaveLength(1);

    await user.type(editor, " second");
    await advance(AUTO_SAVE_DELAY + 100);
    // The first write is still running, so the second save waits.
    expect(writeCalls()).toHaveLength(1);

    await act(async () => { writes[0](); });
    await advance(AUTO_SAVE_DELAY + 100);
    expect(writeCalls()).toHaveLength(2);
    expect(writeCalls()[1][1]).toMatchObject({ content: "first second", expectedContent: "first" });
    await act(async () => { writes[1](); });
    expect(await screen.findByText("All changes saved")).toBeInTheDocument();
  });

  it("does not retry a failed save until the content changes", async () => {
    const user = setupFakeTimers();
    seedWorkspace({ autoSave: true });
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "write_workspace_text_file") throw new Error("disk full");
      return defaultInvokeResult(command, args);
    });
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "x");
    await advance(AUTO_SAVE_DELAY + 100);
    expect(writeCalls()).toHaveLength(1);
    expect(await screen.findByText(/disk full/)).toBeInTheDocument();

    await advance(AUTO_SAVE_DELAY * 5);
    expect(writeCalls()).toHaveLength(1);

    await user.type(editor, "y");
    await advance(AUTO_SAVE_DELAY + 100);
    expect(writeCalls()).toHaveLength(2);
    expect(writeCalls()[1][1]).toMatchObject({ content: "xy" });
  });

  it("cancels a pending auto-save when auto-save is turned off", async () => {
    const user = setupFakeTimers();
    seedWorkspace({ autoSave: true });
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "pending");
    await user.click(screen.getByRole("button", { name: "Help & Settings" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Editor/ }));
    await user.click(screen.getByRole("checkbox", { name: "Auto Save" }));
    expect(screen.getByRole("checkbox", { name: "Auto Save" })).not.toBeChecked();

    await advance(AUTO_SAVE_DELAY * 3);
    expect(writeCalls()).toHaveLength(0);
  });
});

describe("Closing editor tabs", () => {
  it("asks before closing a dirty tab and keeps it when cancelled", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "keep me");
    await user.click(screen.getByRole("button", { name: "Close notes.txt" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(editor).toBeInTheDocument();
    expect(editor).toHaveValue("keep me");
  });

  async function openNotesAndMain(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Expand src" }));
    await user.click(await screen.findByRole("button", { name: /main/ }));
    await screen.findByRole("tab", { name: /main\.ts/ });
  }

  it("Close All asks before discarding a dirty tab, keeps it when cancelled, and still closes the clean ones", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "keep me");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /main\.ts/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close All" }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(editor).toHaveValue("keep me");
    expect(screen.queryByRole("tab", { name: /main\.ts/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /notes\.txt/ })).toBeInTheDocument();
  });

  it("Close All discards a dirty tab after confirmation and leaves the group empty", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "throw away");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /notes\.txt/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close All" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(screen.queryByRole("tab", { name: /notes\.txt/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /main\.ts/ })).toBeNull();
    expect(screen.getByText("No open files")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No file open" })).toBeInTheDocument();
  });

  it("Close Others keeps the clicked tab active and asks before discarding the dirty tab it closes", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "throw away");
    await openNotesAndMain(user);
    fireEvent.contextMenu(screen.getByRole("tab", { name: /main\.ts/ }));
    await user.click(screen.getByRole("menuitem", { name: "Close Others" }));

    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to notes.txt?");
    expect(screen.queryByRole("tab", { name: /notes\.txt/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /main\.ts/ })).toHaveAttribute("aria-selected", "true");
  });

  it("asks before closing a tab whose save is still in flight, even if its text matches the baseline", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    let finishWrite: () => void = () => {};
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "write_workspace_text_file") return new Promise<void>((resolve) => { finishWrite = resolve; });
      return defaultInvokeResult(command, args);
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "being saved");
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    expect(await screen.findByText("Saving changes…")).toBeInTheDocument();
    // Revert the text while the write is still running: the tab looks clean but the disk is about to change.
    await user.clear(editor);
    await user.type(editor, "disk baseline");
    await user.click(screen.getByRole("button", { name: "Close notes.txt" }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/still saving/i);
    expect(screen.getByRole("textbox", { name: "Edit notes.txt" })).toBeInTheDocument();

    finishWrite();
    expect(await screen.findByText("Unsaved changes", { selector: ".code-editor-statusbar span" })).toBeInTheDocument();
  });
});

describe("Native window close guard", () => {
  it("tracks an exited terminal after its workspace is no longer active", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    const confirm = vi.spyOn(window, "confirm");
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    await user.selectOptions(screen.getByRole("combobox", { name: "Active terminal workspace" }), "workspace-2");
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThanOrEqual(2));
    const terminalIds = [...tauriMocks.terminalExitHandlers.keys()];
    expect(terminalIds).toHaveLength(2);

    await act(async () => tauriMocks.terminalExitHandlers.get(terminalIds[1])?.(terminalIds[1]));
    await act(async () => tauriMocks.eventHandlers.get("terminal-exited")?.({ payload: terminalIds[0] }));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  async function requestClose() {
    await waitFor(() => expect(tauriMocks.closeRequestedHandler).not.toBeNull());
    const event = { preventDefault: vi.fn() };
    await act(async () => { await tauriMocks.closeRequestedHandler!(event); });
    return event;
  }

  it("asks before stopping a running terminal when closing the window", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/running terminal session.*close Yerminal/i));
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
    expect(tauriMocks.invoke).not.toHaveBeenCalledWith("close_terminal", expect.anything());
  });

  it("destroys the window after the user confirms stopping running terminals", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/running terminal session.*close Yerminal/i));
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("lets the window close without prompting after the terminal has exited", async () => {
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm");
    render(<App />);
    await waitFor(() => expect(tauriMocks.terminalExitHandlers.size).toBeGreaterThan(0));
    const [sessionId, onExit] = [...tauriMocks.terminalExitHandlers.entries()][0];
    await act(async () => onExit(sessionId));

    const event = await requestClose();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("keeps the window open when closing with unsaved files is cancelled", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/unsaved changes.*notes\.txt.*running terminal session/i);
    expect(tauriMocks.destroy).not.toHaveBeenCalled();
  });

  it("destroys the window after the user confirms discarding unsaved files", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();
    await openNotesAndEdit(user, "unsaved");

    const event = await requestClose();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(tauriMocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("stops listening on unmount and does not register outside Tauri", async () => {
    seedWorkspace();
    const { unmount } = render(<App />);
    await waitFor(() => expect(tauriMocks.onCloseRequested).toHaveBeenCalledTimes(1));
    unmount();
    await waitFor(() => expect(tauriMocks.unlistenCloseRequested).toHaveBeenCalledTimes(1));

    tauriMocks.onCloseRequested.mockClear();
    tauriMocks.isTauri.mockReturnValue(false);
    render(<App />);
    await act(async () => {});
    expect(tauriMocks.onCloseRequested).not.toHaveBeenCalled();
  });
});

describe("Window close guard", () => {
  function dispatchBeforeUnload() {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event;
  }

  it("blocks unloading only while an editor tab has unsaved changes", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);
    openEditorTool();

    await user.click(await screen.findByRole("button", { name: /notes/ }));
    const editor = await screen.findByRole("textbox", { name: "Edit notes.txt" });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    await user.clear(editor);
    await user.type(editor, "edited");
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await user.clear(editor);
    await user.type(editor, "disk baseline");
    // Dirty follows the editor's edit history, as in Monaco: retyping the saved text stays unsaved until a save.
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    await user.keyboard("{Control>}s{/Control}");
    await waitFor(() => expect(dispatchBeforeUnload().defaultPrevented).toBe(false));
  });
});

describe("Workspace controls placement", () => {
  it("keeps workspace management in Explorer and Help & Settings in the activity rail", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    vi.spyOn(window, "prompt").mockReturnValueOnce("Workspace 3").mockReturnValueOnce("Renamed Workspace");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);

    await user.click(screen.getByRole("tab", { name: "Editor" }));
    const explorer = document.querySelector(".tools-panel") as HTMLElement;
    const picker = within(explorer).getByRole("combobox", { name: "Active terminal workspace" });
    expect(within(explorer).getByRole("button", { name: "Workspace actions" })).toBeInTheDocument();
    const titlebar = document.querySelector(".titlebar") as HTMLElement;
    expect(within(titlebar).queryByRole("combobox", { name: "Active terminal workspace" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Help & Settings" })).not.toBeInTheDocument();

    await user.selectOptions(picker, "workspace-2");
    expect(picker).toHaveValue("workspace-2");
    await user.click(within(explorer).getByRole("button", { name: "New workspace" }));
    const createdWorkspaceOption = await within(explorer).findByRole("option", { name: "Workspace 3" });
    const createdWorkspaceId = createdWorkspaceOption.getAttribute("value");
    await chooseWorkspaceAction(user, within(explorer), "Rename workspace");
    expect(await within(explorer).findByRole("option", { name: "Renamed Workspace" })).toBeInTheDocument();
    await chooseWorkspaceAction(user, within(explorer), "Delete workspace");
    await waitFor(() => expect(within(explorer).queryByRole("option", { name: "Renamed Workspace" })).not.toBeInTheDocument());
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces.some((workspace: { id: string }) => workspace.id === createdWorkspaceId)).toBe(false));

    const tools = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(within(tools).getByRole("button", { name: "Help & Settings" })).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: "Help & Settings" }).querySelector("svg")).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: /automatic.*workspace panel/i })).toBeInTheDocument();
    expect(within(tools).getByRole("button", { name: /automatic.*workspace panel/i })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(tools).getByRole("button", { name: "Help & Settings" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog.querySelector("button.settings-close")).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: /Keyboard shortcuts/ }));
    expect(within(dialog).getByRole("heading", { name: /Keyboard shortcuts/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Explorer/ }));
    expect(within(dialog).getByRole("heading", { name: "Explorer" })).toBeInTheDocument();
  });
});
describe("Workspace management safeguards in Explorer", () => {
  it("keeps the final workspace and disables its delete action", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);

    const explorer = document.querySelector(".tools-panel") as HTMLElement;
    await user.click(within(explorer).getByRole("button", { name: "Workspace actions" }));
    expect(within(explorer).getByRole("menuitem", { name: "Delete workspace" })).toBeDisabled();
    expect(within(explorer).getByRole("combobox", { name: "Active terminal workspace" })).toHaveValue("workspace-1");
  });
});
describe("Workspace deletion with unsaved editor tabs", () => {
  it("warns about unsaved files and keeps the workspace and edits when cancelled", async () => {
    const user = userEvent.setup();
    seedTwoWorkspaces();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<App />);
    openEditorTool();

    const editor = await openNotesAndEdit(user, "unsaved work");
    await chooseWorkspaceAction(user, screen, "Delete workspace");

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatch(/unsaved changes.*notes\.txt/i);
    expect(editor).toHaveValue("unsaved work");
    expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(2);
  });

  it("drops the deleted workspace's editor state so auto-save never writes its tabs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    seedTwoWorkspaces({ autoSave: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<App />);
    openEditorTool();

    await openNotesAndEdit(user, "discard me");
    await chooseWorkspaceAction(user, screen, "Delete workspace");
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(1));

    // Well past the 1s auto-save debounce.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(writeCalls()).toHaveLength(0);
  });
});

describe("Stored settings and workspace migration", () => {
  const rootStyle = () => document.documentElement.style;

  it("falls back to default settings when the stored JSON is invalid", async () => {
    localStorage.setItem("yerminal.app-settings.v1", "{not json");
    render(<App />);

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "obsidian"));
    expect(rootStyle().getPropertyValue("--editor-font-size")).toBe("13px");
    expect(rootStyle().getPropertyValue("--terminal-font-size")).toBe("13px");
  });

  it("clamps out-of-range font sizes to the settings dialog's 8-32px range and rejects unknown values", async () => {
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({
      theme: "neon",
      editorFontSize: 99,
      terminalFontSize: 2,
      editorFontFamily: "   ",
      quickOpenScope: "everything",
      autoSave: "yes",
    }));
    render(<App />);

    await waitFor(() => expect(rootStyle().getPropertyValue("--editor-font-size")).toBe("32px"));
    expect(rootStyle().getPropertyValue("--terminal-font-size")).toBe("8px");
    expect(document.documentElement).toHaveAttribute("data-theme", "obsidian");
    expect(rootStyle().getPropertyValue("--editor-font-family")).toBe('"Cascadia Code", Consolas, monospace');
    expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}")).toMatchObject({
      theme: "obsidian", editorFontSize: 32, terminalFontSize: 8, quickOpenScope: "active", autoSave: false,
    });
  });

  it("keeps the editor minimap on by default and persists a stored off choice", async () => {
    const first = render(<App />);
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}")).toMatchObject({ editorMinimap: true }));
    first.unmount();
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ editorMinimap: false }));
    render(<App />);
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}")).toMatchObject({ editorMinimap: false }));
  });

  it("clamps stored sizes between 32 and 40px down to 32px for the editor and the terminal", async () => {
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ editorFontSize: 36, terminalFontSize: 40 }));
    render(<App />);

    await waitFor(() => expect(rootStyle().getPropertyValue("--editor-font-size")).toBe("32px"));
    expect(rootStyle().getPropertyValue("--terminal-font-size")).toBe("32px");
  });

  it("migrates the legacy single-workspace folder list into a terminal workspace", async () => {
    const otherPath = "C:\other";
    localStorage.setItem("yerminal.workspace", JSON.stringify({ folders: [rootPath, otherPath, rootPath, 42], activePath: otherPath }));
    render(<App />);

    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces).toHaveLength(1));
    const [workspace] = JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces;
    expect(workspace).toMatchObject({ name: "Workspace 1", folderPaths: [rootPath, otherPath], rootPath: otherPath });
  });

  it("adds legacy folders only to the active workspace when upgrading saved workspaces without folder lists", async () => {
    const otherPath = "C:\other";
    localStorage.setItem("yerminal.workspace", JSON.stringify({ folders: [otherPath], activePath: otherPath }));
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [
        { id: "workspace-a", name: "A", rootPath },
        { id: "workspace-b", name: "B", rootPath: "C:\b" },
      ],
      activeId: "workspace-a",
    }));
    render(<App />);

    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}").workspaces[0].folderPaths).toBeDefined());
    const stored = JSON.parse(localStorage.getItem("yerminal.terminal-workspaces") ?? "{}");
    expect(stored.activeId).toBe("workspace-a");
    expect(stored.workspaces).toEqual([
      { id: "workspace-a", name: "A", rootPath: otherPath, folderPaths: [otherPath, rootPath], groups: [{ id: "terminal-group-default", name: "Terminal 1" }], activeGroupId: "terminal-group-default" },
      { id: "workspace-b", name: "B", rootPath: "C:\b", folderPaths: ["C:\b"], groups: [{ id: "terminal-group-default", name: "Terminal 1" }], activeGroupId: "terminal-group-default" },
    ]);
  });
});
