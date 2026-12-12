import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(() => Promise.resolve()),
  isTauri: vi.fn(() => true),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    tauri.handlers.set(name, handler);
    return Promise.resolve(() => tauri.handlers.delete(name));
  }),
}));

import { useTerminalAttention, type TerminalAttentionOptions } from "../../src/features/terminal/useTerminalAttention";
import { resetTerminalAttention, terminalAttentionIds } from "../../src/features/terminal/terminalAttentionStore";

function Harness(props: TerminalAttentionOptions) {
  useTerminalAttention(props);
  return null;
}

const base: TerminalAttentionOptions = {
  settings: { enabled: true, detectIdle: true },
  mainView: "terminals",
  visibleTerminalIds: ["a"],
  focusedTerminalId: null,
  terminals: [{ id: "a", name: "api" }, { id: "b", name: "logs" }],
  onReveal: vi.fn(),
};

const emit = async (name: string, payload: unknown) => {
  await act(async () => { tauri.handlers.get(name)?.({ payload }); });
};

describe("useTerminalAttention", () => {
  beforeEach(() => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });
  afterEach(() => {
    cleanup();
    resetTerminalAttention();
    tauri.invoke.mockClear();
    tauri.handlers.clear();
    vi.restoreAllMocks();
  });

  it("sends the settings to the backend", async () => {
    await act(async () => { render(<Harness {...base} settings={{ enabled: true, detectIdle: false }} />); });
    expect(tauri.invoke).toHaveBeenCalledWith("configure_terminal_attention", { enabled: true, detectIdle: false });
  });

  it("badges and toasts a terminal the user is not looking at", async () => {
    await act(async () => { render(<Harness {...base} />); });
    await emit("terminal-attention", { sessionId: "b", source: "signal", title: null, body: "Done" });
    expect([...terminalAttentionIds()]).toEqual(["b"]);
    expect(tauri.invoke).toHaveBeenCalledWith("show_terminal_attention_toast", { sessionId: "b", title: "logs needs attention", body: "Done" });
  });

  it("ignores a notice for the terminal on screen", async () => {
    await act(async () => { render(<Harness {...base} />); });
    await emit("terminal-attention", { sessionId: "a", source: "idle", title: null, body: null });
    expect(terminalAttentionIds().size).toBe(0);
    expect(tauri.invoke).not.toHaveBeenCalledWith("show_terminal_attention_toast", expect.anything());
  });

  it("clears the badge once the terminal is shown", async () => {
    const view = render(<Harness {...base} />);
    await act(async () => undefined);
    await emit("terminal-attention", { sessionId: "b", source: "signal", title: "x", body: null });
    expect(terminalAttentionIds().has("b")).toBe(true);
    await act(async () => { view.rerender(<Harness {...base} visibleTerminalIds={["a", "b"]} />); });
    expect(terminalAttentionIds().has("b")).toBe(false);
  });

  it("reveals the terminal when its toast is clicked", async () => {
    const onReveal = vi.fn();
    await act(async () => { render(<Harness {...base} onReveal={onReveal} />); });
    await emit("terminal-attention-activate", "b");
    expect(onReveal).toHaveBeenCalledWith("b");
  });
});
