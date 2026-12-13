import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  listen: vi.fn(async () => () => {}),
  onFocusChanged: vi.fn(async () => () => {}),
  open: vi.fn(async () => null),
  confirm: vi.fn(async () => true),
  revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: tauri.onFocusChanged }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: tauri.open, confirm: tauri.confirm }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: tauri.revealItemInDir }));
vi.mock("../../src/features/terminal/TerminalPane", async () => {
  const React = await import("react");
  return {
    default: ({ sessionId }: { sessionId: string }) => React.createElement("div", { "data-testid": "mock-terminal", "data-session-id": sessionId }),
  };
});

import App from "../../src/App";
import { publishTerminalResourceMetrics, resetTerminalResourceStore, setTerminalResourceMonitor } from "../../src/features/terminal/terminalResourceStore";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("yerminal.app-settings.v1", JSON.stringify({ terminalUseDefaults: true }));
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({
    workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: "C:/repo", folderPaths: ["C:/repo"] }],
    activeId: "workspace-1",
  }));
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string) => command === "attach_terminal_output" ? { events: [] } : undefined);
});

afterEach(() => {
  cleanup();
  resetTerminalResourceStore();
});

describe("terminal sidebar: memory and CPU on each row", () => {
  it("shows the stat on the row's name line, outside the folder line, while the monitor is on", async () => {
    setTerminalResourceMonitor(true);
    render(<App />);
    const pane = await screen.findByTestId("mock-terminal");
    const sessionId = pane.dataset.sessionId ?? "";
    publishTerminalResourceMetrics([{ sessionId, available: true, processCount: 2, memoryBytes: 5 * 1024 * 1024, cpuPercent: 3 }]);

    const row = document.querySelector<HTMLElement>(".ts-card");
    expect(row).not.toBeNull();
    await waitFor(() => expect(row!.querySelector(".terminal-resource-stat")).not.toBeNull());
    expect(row!.querySelector(".ts-card-line .terminal-resource-stat")).toBeNull();
    expect(row!.querySelector(".terminal-resource-stat")?.textContent).toBe("5.00 MB · 3%");
  });
});
