import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { useDesign } from "../../src/features/design/useDesign";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const listeners = new Map<string, (event: { payload: unknown }) => void>();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return Promise.resolve(() => { listeners.delete(name); });
  }),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: vi.fn(),
}));

vi.mock("../../src/features/app-panel/platform", () => ({
  APPS_UNSUPPORTED_HINT: "Available on Windows only",
  isWindowsPlatform: () => true,
}));

vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: () => <div data-testid="mock-terminal">Terminal Pane</div>,
}));

vi.mock("../../src/features/design/DesignPane", () => ({
  DesignPane: () => <div data-testid="design-pane">Design Pane</div>,
}));

afterEach(() => {
  cleanup();
  listeners.clear();
  vi.restoreAllMocks();
});

describe("Apps panel and Design pane mutual exclusivity", () => {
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
      if (command === "app_panel_state") return { apps: [], active: null };
      if (command === "app_panel_apps_list") return [];
      if (command === "design_session_current") return null;
      if (command === "design_rounds") return [];
      return undefined;
    });
  });

  it("closes Apps panel when opening Design, and closes Design when opening Apps", async () => {
    render(<App />);
    const appsBtn = screen.getByRole("button", { name: "Apps" });
    const designBtn = screen.getByRole("button", { name: "Design" });

    fireEvent.click(appsBtn);
    expect(appsBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("design-pane")).toBeNull();

    fireEvent.click(designBtn);
    await waitFor(() => expect(screen.getByTestId("design-pane")).toBeInTheDocument());
    expect(appsBtn.getAttribute("aria-pressed")).toBe("false");
    expect(designBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(appsBtn);
    await waitFor(() => expect(screen.queryByTestId("design-pane")).toBeNull());
    expect(appsBtn.getAttribute("aria-pressed")).toBe("true");
    expect(designBtn.getAttribute("aria-pressed")).toBe("false");
  });

  it("closes Apps panel when a design-open event arrives", async () => {
    render(<App />);
    const appsBtn = screen.getByRole("button", { name: "Apps" });

    fireEvent.click(appsBtn);
    expect(appsBtn.getAttribute("aria-pressed")).toBe("true");

    await waitFor(() => expect(listeners.has("design-open")).toBe(true));
    act(() => {
      listeners.get("design-open")?.({ payload: { project: "C:/repo", target: { url: "http://localhost:5173" } } });
    });

    await waitFor(() => expect(screen.getByTestId("design-pane")).toBeInTheDocument());
    expect(appsBtn.getAttribute("aria-pressed")).toBe("false");
  });

  it("clears a launched target when useDesign closes, but keeps non-launched targets", async () => {
    const { result } = renderHook(() => useDesign());
    await waitFor(() => expect(vi.mocked(listen)).toHaveBeenCalledWith("design-open", expect.any(Function)));

    act(() => {
      listeners.get("design-open")?.({
        payload: { project: "C:/repo", target: { app_id: "design-launch-1", name: "preview", launched: true } },
      });
    });
    expect(result.current.active).toBe(true);
    expect(result.current.target).toEqual({ appId: "design-launch-1", launched: true, name: "preview" });

    act(() => { result.current.close(); });
    expect(result.current.active).toBe(false);
    expect(result.current.target).toBeNull();

    act(() => {
      listeners.get("design-open")?.({
        payload: { project: "C:/repo", target: { app_id: "notepad" } },
      });
    });
    expect(result.current.target).toEqual({ appId: "notepad" });

    act(() => { result.current.close(); });
    expect(result.current.active).toBe(false);
    expect(result.current.target).toEqual({ appId: "notepad" });
  });
});
