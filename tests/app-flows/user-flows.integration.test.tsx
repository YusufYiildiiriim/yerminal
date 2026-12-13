import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {  describe, it, expect  } from "vitest";
import {  openEditorTool, rootPath, invokeMock, seedWorkspace, defaultInvokeResult, InvokeArgs, registerAppFlowHooks  } from "./harness";
import App from "../../src/App";

registerAppFlowHooks();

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

    await user.click(screen.getByRole("button", { name: "Settings" }));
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

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: /Foundry/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("yerminal.app-settings.v1") ?? "{}").theme).toBe("foundry"));
    expect(document.documentElement).toHaveAttribute("data-theme", "foundry");

    await user.click(screen.getByRole("button", { name: "Close settings" }));
    await user.click(screen.getByRole("button", { name: "Git" }));
    await waitFor(() => expect(invokeMock.mock.calls.some(([command]) => command === "git_status")).toBe(true));
    await user.click(await screen.findByRole("button", { name: /notes.*M/ }));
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
    await user.click(screen.getByRole("button", { name: /notes.*M/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This diff exceeds the 1 MiB preview limit.");
  });

  it("shows the friendly diff limit message when the backend rejects an oversized patch", async () => {
    const user = userEvent.setup();
    seedWorkspace();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    await waitFor(() => expect(invokeMock.mock.calls.some(([command]) => command === "git_status")).toBe(true));
    await user.click(await screen.findByRole("button", { name: /notes.*M/ }));
    await screen.findByRole("region", { name: "File diff" });
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_diff") throw "Diff is too large to preview (maximum 1 MiB)";
      return defaultInvokeResult(command, args);
    });
    await user.click(screen.getByRole("button", { name: /notes.*M/ }));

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
    await user.click(await screen.findByRole("button", { name: /journal.*M/ }));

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
    expect(within(banner).getByText("Resolve 1 file, then commit the merge.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Commit merge" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Abort merge…" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Open src/a.txt" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("read_workspace_text_file", expect.objectContaining({ path: `${rootPath.replace(/[\/]+$/, "")}/src/a.txt` })));
  });

  it("lists commits ahead of the upstream in Git Changes and opens a picked file's commit diff", async () => {
    const user = userEvent.setup();
    const sha = "c".repeat(40);
    seedWorkspace();
    invokeMock.mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "git_outgoing_commits") return [{ id: sha, shortId: "cccccccc", message: "Local change", author: "Alex", timestamp: 1700000000, parents: [], branches: [] }];
      if (command === "git_commit_files") return [{ path: "notes.txt", kind: "modified" }];
      return defaultInvokeResult(command, args);
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Git" }));
    await user.click(await screen.findByRole("tab", { name: /^Outgoing/ }));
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
    await user.click(await screen.findByRole("tab", { name: /^History/ }));
    const history = await screen.findByRole("region", { name: "History" });
    expect(screen.queryByRole("region", { name: "Outgoing commits" })).not.toBeInTheDocument();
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
    await waitFor(() => expect(document.querySelector(".git-commit-button .git-commit-label")).toHaveTextContent("Commit 1 staged"));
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
    expect(await screen.findByText("a.tsx")).toBeInTheDocument();
    expect(screen.getAllByText("src/ui").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Tree view" }));
    expect(document.querySelector(".change-folder")).toBeNull();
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
