import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { CURRENT_VERSION } from "../../src/features/releaseNotes/releaseNotes";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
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
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: () => <div data-testid="mock-terminal">Terminal Pane</div>,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("sidebar version entry", () => {
  it("shows the app version in the sidebar footer, not in the workspace rail", () => {
    render(<App />);
    const rail = screen.getByRole("navigation", { name: "Workspace tools" });
    expect(within(rail).queryByRole("button", { name: `Version v${CURRENT_VERSION}` })).not.toBeInTheDocument();
    const footer = document.querySelector(".tools-panel .workspace-layout-block") as HTMLElement;
    const version = within(footer).getByRole("button", { name: `Version v${CURRENT_VERSION}` });
    expect(version).toHaveTextContent(`v${CURRENT_VERSION}`);
  });

  it("opens the version notes dialog from the sidebar footer entry", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: `Version v${CURRENT_VERSION}` }));
    expect(screen.getByRole("dialog", { name: "Version notes" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Version notes" })).not.toBeInTheDocument();
  });
});
