import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import * as hostCommands from "../../src/features/app-panel/hostCommands";
import { useHostedWindow } from "../../src/features/app-panel/useHostedWindow";
import { AgentUsageIndicator } from "../../src/features/agent-usage/AgentUsageIndicator";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const usageSnapshot = {
  status: "ok",
  generatedAtMs: Date.UTC(2026, 10, 20, 12, 0, 0),
  agents: [],
};

beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.isTauri.mockReturnValue(true);
  tauri.invoke.mockImplementation(async (command: string) => {
    if (command === "agent_usage_snapshot") return usageSnapshot;
    return null;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AgentUsageIndicator overlay pre-hide (#179)", () => {
  it("waits for prepareOverlayHide before rendering the popover and releases on close", async () => {
    const pending = deferred<() => void>();
    const release = vi.fn();
    vi.spyOn(hostCommands, "prepareOverlayHide").mockReturnValue(pending.promise);

    render(<AgentUsageIndicator enabled />);
    const trigger = screen.getByRole("button", { name: "Agent usage" });

    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await act(async () => {
      pending.resolve(release);
      await pending.promise;
    });

    expect(screen.getByRole("dialog", { name: "Agent usage" })).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(release).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases the overlay hold on Escape, outside pointerdown, and unmount", async () => {
    const releaseEscape = vi.fn();
    const releaseOutside = vi.fn();
    const releaseUnmount = vi.fn();
    vi.spyOn(hostCommands, "prepareOverlayHide")
      .mockResolvedValueOnce(releaseEscape)
      .mockResolvedValueOnce(releaseOutside)
      .mockResolvedValueOnce(releaseUnmount);

    const view = render(<AgentUsageIndicator enabled />);
    const trigger = screen.getByRole("button", { name: "Agent usage" });

    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Agent usage" })).toBeInTheDocument());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();
    expect(releaseEscape).toHaveBeenCalledTimes(1);

    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Agent usage" })).toBeInTheDocument());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();
    expect(releaseOutside).toHaveBeenCalledTimes(1);

    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Agent usage" })).toBeInTheDocument());
    view.unmount();
    expect(releaseUnmount).toHaveBeenCalledTimes(1);
  });

  it("cancels an in-flight open on rapid second click and releases immediately", async () => {
    const pending = deferred<() => void>();
    const release = vi.fn();
    vi.spyOn(hostCommands, "prepareOverlayHide").mockReturnValue(pending.promise);

    render(<AgentUsageIndicator enabled />);
    const trigger = screen.getByRole("button", { name: "Agent usage" });

    fireEvent.click(trigger);
    fireEvent.click(trigger);

    await act(async () => {
      pending.resolve(release);
      await pending.promise;
    });

    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("hides an active hosted native window before mounting the popover and restores it on close", async () => {
    const hideGate = deferred<null>();
    const hostEl = document.createElement("div");
    const rect = () => ({ x: 800, y: 40, width: 400, height: 600 });

    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "agent_usage_snapshot") return usageSnapshot;
      if (command === "app_panel_set_visible" && args?.visible === false) return hideGate.promise;
      return null;
    });

    const hook = renderHook(() => useHostedWindow({
      visibleHere: true,
      inStage: false,
      tabDrag: false,
      width: 400,
      placementKey: "dock",
      hostElement: () => hostEl,
      currentRect: rect,
    }));

    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: true, seq: expect.any(Number) }));
    tauri.invoke.mockClear();

    render(<AgentUsageIndicator enabled />);
    const trigger = screen.getByRole("button", { name: "Agent usage" });

    fireEvent.click(trigger);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: false, seq: expect.any(Number) }));
    // Snapshot was taken before hiding, and the popover is still not in the DOM while hide is in flight.
    const callsBefore = tauri.invoke.mock.calls.map(([cmd]) => cmd);
    expect(callsBefore.indexOf("app_panel_snapshot")).toBeLessThan(callsBefore.indexOf("app_panel_set_visible"));
    expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull();

    await act(async () => {
      hideGate.resolve(null);
      await hideGate.promise;
    });

    await waitFor(() => expect(screen.getByRole("dialog", { name: "Agent usage" })).toBeInTheDocument());
    expect(hook.result.current.covered).toBe(true);
    // Regression (#179): pre-hide must never trigger an intervening set_visible(true) before or while the popover opens.
    const visibleCallsWhileOpen = tauri.invoke.mock.calls
      .filter(([cmd]) => cmd === "app_panel_set_visible")
      .map(([, args]) => (args as { visible: boolean }).visible);
    expect(visibleCallsWhileOpen).toEqual([false]);

    // Closing the popover releases the hold and restores the native window.
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Agent usage" })).toBeNull());
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("app_panel_set_visible", { visible: true, seq: expect.any(Number) }));
    hook.unmount();
  });
});
