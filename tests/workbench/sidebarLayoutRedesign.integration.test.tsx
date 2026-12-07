import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { invoke } from "@tauri-apps/api/core";
import { chooseWorkspaceAction } from "../shellMenus";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: vi.fn(),
}));

vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: () => <div data-testid="mock-terminal">Terminal Pane</div>,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Sidebar and header layout redesign", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
    localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
      workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: "C:/repo", folderPaths: ["C:/repo"] }],
      activeId: "workspace-1",
    }));
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "attach_terminal_output") return { events: [] };
      return undefined;
    });
  });

  it("puts Terminal and Editor in the switch under the workspace picker, keeps Git tools in the rail and switches panels on click", async () => {
    const user = userEvent.setup();
    render(<App />);
    const titlebar = document.querySelector(".titlebar") as HTMLElement;
    expect(titlebar).toBeInTheDocument();
    expect(within(titlebar).queryByRole("navigation", { name: "Tool pages" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Explorer" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Git Changes" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Git Graph" })).not.toBeInTheDocument();

    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    const railLabels = within(rail).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(railLabels.slice(0, 3)).toEqual(["Terminals", "Editor", "Git"]);
    // Stitch terminals rail: a top group (Terminals, Editor, Git) and a bottom group (Settings, Auto-hide); no separator or version label.
    expect(rail.querySelectorAll(".rail-group")).toHaveLength(2);
    expect(rail.querySelector(".tool-sidebar-separator")).not.toBeInTheDocument();
    const switcher = screen.getByRole("tablist", { name: "Editor / Terminal" });
    expect(within(switcher).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Terminals", "Editor"]);
    expect(within(rail).getByRole("button", { name: "Terminals" })).toHaveAttribute("aria-pressed", "true");

    await user.click(within(rail).getByRole("button", { name: "Git" }));
    expect(within(rail).getByRole("button", { name: "Git" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("region", { name: "Git Changes" })).toBeInTheDocument();
    const gitSwitcher = screen.getByRole("tablist", { name: "Git" });
    expect(within(gitSwitcher).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Git Changes", "Git Graph"]);
    await user.click(within(gitSwitcher).getByRole("tab", { name: "Git Graph" }));
    expect(screen.getByRole("region", { name: "Git Graph" })).toBeInTheDocument();
    await user.click(within(rail).getByRole("button", { name: "Terminals" }));
    expect(screen.getByRole("tab", { name: "Terminals" })).toHaveAttribute("aria-selected", "true");
    await user.click(within(rail).getByRole("button", { name: "Git" }));
    expect(screen.getByRole("tab", { name: "Git Graph" })).toHaveAttribute("aria-selected", "true");
    // The + and CPU/RAM buttons should no longer be in the titlebar
    expect(within(titlebar).queryByRole("button", { name: "Add terminal" })).not.toBeInTheDocument();
    expect(within(titlebar).queryByRole("button", { name: "Resource usage" })).not.toBeInTheDocument();
  });

  it("renders a gear icon, not a '?' text glyph, on the Settings rail button", () => {
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    const settings = within(rail).getByRole("button", { name: "Settings" });
    expect(settings.querySelector("svg")).toBeInTheDocument();
    expect(settings.querySelector(".tool-sidebar-icon")?.textContent).toBe("");
    // Settings follows the tool pages in the rail
    const buttons = within(rail).getAllByRole("button");
    expect(buttons.indexOf(settings)).toBeGreaterThan(buttons.findIndex((button) => button.getAttribute("aria-label") === "Git"));
  });

  it("shows the Stitch terminals sidebar: group label, selector, cards, folder and add buttons, layout toggle", () => {
    render(<App />);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    expect(within(panel).queryByRole("region", { name: "Explorer" })).not.toBeInTheDocument();
    expect(within(panel).getByText("Group")).toBeInTheDocument();
    expect(within(panel).getByText(/^[0-9]+ groups? · [0-9]+ terminals?$/)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Choose terminal group" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Resource usage" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: /^Workspace / })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Add terminal" })).toBeInTheDocument();
    const layout = within(panel).getByRole("group", { name: "Terminal layout mode" });
    expect(within(layout).getByRole("button", { name: "Split" })).toBeInTheDocument();
    expect(within(layout).getByRole("button", { name: "Free" })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "New group" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Go to file" })).not.toBeInTheDocument();
    expect(panel.querySelector(".workspace-row")).toBeNull();
  });

  it("shows the Explorer file tree with Go to file and the editor layout block when Editor is selected", async () => {
    const user = userEvent.setup();
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    await user.click(screen.getByRole("tab", { name: "Editor" }));

    const panel = document.querySelector(".tools-panel") as HTMLElement;
    expect(within(panel).getByRole("region", { name: "Explorer" })).toBeInTheDocument();
    expect(within(panel).queryByRole("heading", { name: "Explorer" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Go to file" })).toHaveAttribute("title", "Go to file (Ctrl+P)");
    expect(within(panel).queryByRole("button", { name: "Add terminal" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("group", { name: "Editor group layout mode" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "New group" })).toBeInTheDocument();
  });

  it("runs the add-folder flow from the workspace folder menu", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^Workspace / }));
    await user.click(await screen.findByRole("menuitem", { name: "+ Add folder to workspace" }));
    expect(await screen.findByText("Launch the desktop app to add workspace folders.")).toBeInTheDocument();
  });

  it("opens Quick Open from the Explorer Go to file button", async () => {
    const user = userEvent.setup();
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    await user.click(screen.getByRole("tab", { name: "Editor" }));
    await user.click(screen.getByRole("button", { name: "Go to file" }));
    expect(screen.getByRole("dialog", { name: /quick open/i })).toBeInTheDocument();
  });

  it("switches the main view with the rail: Editor shows the editor breadcrumb, Terminal shows the terminal group", async () => {
    const user = userEvent.setup();
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    await user.click(screen.getByRole("tab", { name: "Editor" }));
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent(/^Editor$/);
    await user.click(screen.getByRole("tab", { name: "Terminals" }));
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent("Terminal · Terminal 1");
  });

  it("Git shortcuts select the rail tool and switch the main view to the editor", async () => {
    const user = userEvent.setup();
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent("Terminal · Terminal 1");
    await user.keyboard("{Control>}{Shift>}g{/Shift}{/Control}");
    expect(screen.getByRole("tab", { name: "Git Changes" })).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent(/^Git Changes/);
    await user.click(within(rail).getByRole("button", { name: "Terminals" }));
    await user.keyboard("{Control>}{Shift>}b{/Shift}{/Control}");
    expect(screen.getByRole("tab", { name: "Git Graph" })).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector(".titlebar-breadcrumb")).toHaveTextContent(/^Git Graph/);
  });

  it("labels the side panel layout block as a group", () => {
    render(<App />);
    expect(screen.getByRole("group", { name: "Terminal layout mode" })).toBeInTheDocument();
  });

  it("shows a breadcrumb in the titlebar instead of Workspace views tabs", () => {
    render(<App />);
    const titlebar = document.querySelector(".titlebar") as HTMLElement;
    expect(within(titlebar).queryByRole("tablist", { name: "Workspace views" })).not.toBeInTheDocument();
    // The kind and the name are separate spans so the bar can style them; the text content stays "Kind · name".
    const breadcrumb = titlebar.querySelector(".titlebar-breadcrumb") as HTMLElement;
    expect(breadcrumb).toHaveTextContent("Terminal · Terminal 1");
    expect(breadcrumb).not.toHaveAttribute("aria-live");
  });

  it("toggles the resource panel from the activity button next to the group counts", async () => {
    const user = userEvent.setup();
    render(<App />);

    const cpuRamButton = screen.getByRole("button", { name: "Resource usage" });
    expect(document.getElementById("terminal-resource-panel")).not.toBeInTheDocument();

    await user.click(cpuRamButton);
    expect(document.getElementById("terminal-resource-panel")).toBeInTheDocument();
  });

  it("keeps workspace actions in the folder menu, closes it on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<App />);
    const panel = document.querySelector(".tools-panel") as HTMLElement;
    const trigger = within(panel).getByRole("button", { name: /^Workspace / });

    await user.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Workspace" });
    const labels = Array.from(menu.querySelectorAll(".wfm-label")).map((item) => item.textContent);
    expect(labels).toEqual(expect.arrayContaining(["New workspace…", "Open folder…", "Open workspace…", "Rename workspace"]));
    expect(within(menu).getByRole("menuitem", { name: /^Close workspace|^Delete workspace/ })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Workspace" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
