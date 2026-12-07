import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: async () => () => {}, onCloseRequested: async () => () => {}, destroy: async () => {} }),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn() }));

vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: () => <div data-testid="mock-terminal">Terminal Pane</div>,
}));

const rootPath = "C:\\repo";
const now = Math.floor(Date.now() / 1000);

const commits = [
  { id: "a".repeat(40), shortId: "aaaaaaaa", message: "Add graph view", author: "Alex", timestamp: now - 30 * 60, parents: ["b".repeat(40)], branches: ["develop", "origin/develop"] },
  { id: "b".repeat(40), shortId: "bbbbbbbb", message: "Fix branch list", author: "Alex", timestamp: now - 26 * 3600, parents: ["c".repeat(40)], branches: ["main"] },
  { id: "c".repeat(40), shortId: "cccccccc", message: "Initial setup", author: "Alex", timestamp: now - 3 * 86400 - 3600, parents: [], branches: [] },
];

const branches = [
  { name: "develop", isRemote: false, isHead: true, ahead: 2, behind: 0 },
  { name: "main", isRemote: false, isHead: false, ahead: null, behind: null },
  { name: "origin/develop", isRemote: true, isHead: false, ahead: null, behind: null },
  { name: "origin/main", isRemote: true, isHead: false, ahead: null, behind: null },
];

const files = [
  { path: "src/App.tsx", kind: "modified" },
  { path: "src/features/git/GitGraphView.tsx", kind: "added" },
];

const patch = "diff --git a/src/App.tsx b/src/App.tsx\n@@ -1 +1 @@\n-old line\n+new line\n";

function seedWorkspace() {
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath] }],
    activeId: "workspace-1",
  }));
}

type GitMockOptions = {
  repo?: boolean;
  history?: typeof commits;
  branchList?: typeof branches;
  failHistoryAt?: number;
  failDiff?: boolean;
};

function installGitMock(options: GitMockOptions = {}) {
  const history = options.history ?? commits;
  let failedOnce = false;
  vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "attach_terminal_output") return { events: [] };
    if (command === "git_repository_info") return options.repo === false ? undefined : { root: rootPath, branch: "develop", state: "clean" };
    if (command === "git_history") {
      const skip = Number(args?.skip ?? 0);
      const limit = Number(args?.limit ?? 51);
      if (options.failHistoryAt !== undefined && skip === options.failHistoryAt && !failedOnce) {
        failedOnce = true;
        throw "history unavailable";
      }
      return history.slice(skip, skip + limit);
    }
    if (command === "git_branches") return options.branchList ?? branches;
    if (command === "git_commit_files") return files;
    if (command === "git_commit_file_diff") {
      if (options.failDiff) throw "diff unavailable";
      return patch;
    }
    if (command === "git_commit_file_content") return { content: "content", sourceLabel: "snapshot" };
    return undefined;
  });
}

async function openGitGraph(user: ReturnType<typeof userEvent.setup>) {
  const rail = screen.getByRole("navigation", { name: "Workspace tools" });
  await user.keyboard("{Control>}{Shift>}b{/Shift}{/Control}");
  return rail;
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  seedWorkspace();
  vi.mocked(invoke).mockReset();
  installGitMock();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Git Graph lives in the side panel: one commit list, commit details under the commit", () => {
  it("opens one flat list of the current branch's commits, with hash and author initial, and no branch rows", async () => {
    const user = userEvent.setup();
    render(<App />);
    const rail = await openGitGraph(user);
    expect(screen.getByRole("tab", { name: "Git Graph" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "Commit graph" })).not.toBeInTheDocument();
    await waitFor(() => expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent(/^Git Graph/));

    const panel = document.querySelector(".tools-panel") as HTMLElement;
    expect(within(panel).queryByText("Branches")).not.toBeInTheDocument();
    expect(within(panel).queryByText("Remotes")).not.toBeInTheDocument();
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    const row = await within(list).findByRole("button", { name: /Add graph view/ });
    expect(within(row).getByText("aaaaaaa")).toBeInTheDocument();
    expect(within(row).getByText("A")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("git_history", expect.objectContaining({ branch: "develop", skip: 0 }));
  });

  it("clicking a commit opens its message, author, date and changed files right under it, and clicking again closes them", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    const commit = await within(list).findByRole("button", { name: /Add graph view/ });
    await user.click(commit);

    expect(commit).toHaveAttribute("aria-expanded", "true");
    const details = await within(list).findByRole("region", { name: "Details for Add graph view" });
    expect(commit.closest("li")?.contains(details)).toBe(true);
    expect(within(details).getByText("Author")).toBeInTheDocument();
    expect(within(details).getByText("Alex")).toBeInTheDocument();
    expect(within(details).getByText("Parent")).toBeInTheDocument();
    expect(within(details).getByText("bbbbbbb")).toBeInTheDocument();
    expect(within(details).getByRole("button", { name: "Copy hash" })).toBeInTheDocument();
    expect(await within(details).findByText("Changed files (2)")).toBeInTheDocument();
    expect(await within(details).findByRole("button", { name: "src/App.tsx" })).toBeInTheDocument();
    expect(within(details).getByRole("button", { name: "src/features/git/GitGraphView.tsx" })).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("git_commit_files", { path: rootPath, commitId: "a".repeat(40) });
    expect(screen.queryByRole("region", { name: "Commit details" })).not.toBeInTheDocument();

    await user.click(commit);
    expect(commit).toHaveAttribute("aria-expanded", "false");
    expect(within(list).queryByRole("region", { name: "Details for Add graph view" })).not.toBeInTheDocument();
  });

  it("clicking a changed file opens what that commit changed in the editor, with added and removed lines marked", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    await user.click(await within(list).findByRole("button", { name: /Add graph view/ }));
    const details = await within(list).findByRole("region", { name: "Details for Add graph view" });
    await user.click(await within(details).findByRole("button", { name: "src/App.tsx" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("git_commit_file_diff", { path: rootPath, commitId: "a".repeat(40), filePath: "src/App.tsx" }));
    await waitFor(() => expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent("Git Graph · aaaaaaa · App.tsx"));
    const diff = await screen.findByRole("region", { name: "File diff" });
    expect(within(diff).getByText("new line")).toBeInTheDocument();
    expect(within(diff).getByText("old line")).toBeInTheDocument();
    expect(diff.querySelector(".has-added")).toBeInTheDocument();
    expect(diff.querySelector(".has-removed")).toBeInTheDocument();
    expect(within(diff).getByText("aaaaaaaa")).toHaveClass("diff-view-side");
    expect(within(diff).queryByText("Working Tree")).not.toBeInTheDocument();
  });

  it("right-clicking a commit opens its details too", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    fireEvent.contextMenu(await within(list).findByRole("button", { name: /Initial setup/ }));
    const details = await within(list).findByRole("region", { name: "Details for Initial setup" });
    expect(await within(details).findByRole("button", { name: "src/App.tsx" })).toBeInTheDocument();
  });

  it("shows an inline error under the commit when its files cannot be loaded", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    await within(list).findByRole("button", { name: /Add graph view/ });
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "git_commit_files") throw "files unavailable";
      return undefined;
    });
    await user.click(within(list).getByRole("button", { name: /Add graph view/ }));
    const details = await within(list).findByRole("region", { name: "Details for Add graph view" });
    expect(await within(details).findByRole("alert")).toHaveTextContent("files unavailable");
  });

  it("filters the list by message, hash or author as the user types", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    await within(list).findByRole("button", { name: /Fix branch list/ });
    const filterInput = within(panel).getByRole("textbox", { name: "Filter commits" });
    filterInput.focus();
    await user.keyboard("GRAPH");
    expect(within(list).getByRole("button", { name: /Add graph view/ })).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /Fix branch list/ })).not.toBeInTheDocument();
  });

  it("Copy hash puts the full commit id on the clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const list = await within(panel).findByRole("list", { name: "Commits on develop" });
    await user.click(await within(list).findByRole("button", { name: /Add graph view/ }));
    const details = await within(list).findByRole("region", { name: "Details for Add graph view" });
    await user.click(within(details).getByRole("button", { name: "Copy hash" }));
    expect(writeText).toHaveBeenCalledWith("a".repeat(40));
  });

  it("Ctrl+Shift+B selects Git Graph in the rail", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.keyboard("{Control>}{Shift>}b{/Shift}{/Control}");
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(screen.getByRole("tab", { name: "Git Graph" })).toHaveAttribute("aria-selected", "true");
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    expect(await within(panel).findByRole("list", { name: "Commits on develop" })).toBeInTheDocument();
  });
});

describe("Git Graph repository picker", () => {
  it("lets the user pick which opened repository the graph shows", async () => {
    const otherPath = "C:\other-repo";
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath, folderPaths: [rootPath, otherPath] }],
      activeId: "workspace-1",
    }));
    const historyCalls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "attach_terminal_output") return { events: [] };
      if (command === "git_repository_info") return { root: args?.path, branch: args?.path === otherPath ? "trunk" : "develop", state: "clean" };
      if (command === "git_history") { historyCalls.push(String(args?.path)); return commits; }
      return undefined;
    });
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const picker = await screen.findByRole("combobox", { name: "Select repository" });
    await waitFor(() => expect(historyCalls).toContain(rootPath));
    await user.selectOptions(picker, otherPath);
    await waitFor(() => expect(historyCalls).toContain(otherPath));
  });
});

describe("Git Graph branch switcher", () => {
  it("switches branch from the panel header and reloads the repository and its commit list", async () => {
    let current = "develop";
    let historyLoads = 0;
    vi.mocked(invoke).mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "attach_terminal_output") return { events: [] };
      if (command === "git_repository_info") return { root: rootPath, branch: current, state: "clean" };
      if (command === "git_branches") return branches.map((branch) => ({ ...branch, isHead: branch.name === current }));
      if (command === "git_history") { historyLoads += 1; return commits; }
      if (command === "git_checkout_branch") { current = String(args?.name); return { root: rootPath, branch: current, state: "clean" }; }
      return undefined;
    });
    const user = userEvent.setup();
    render(<App />);
    await openGitGraph(user);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    await user.click(await within(panel).findByRole("button", { name: "Switch branch, current develop" }));
    const loadsBefore = historyLoads;
    const target = branches.find((branch) => !branch.isRemote && branch.name !== "develop")!;
    // The popover is an overlay portalled to the app shell, so it is queried from the document, not the panel.
    await user.click(await screen.findByRole("button", { name: `Checkout ${target.name}` }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("git_checkout_branch", { path: rootPath, name: target.name }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: `Switch branch, current ${target.name}` })).toBeInTheDocument());
    expect(historyLoads).toBeGreaterThan(loadsBefore);
  });
});
