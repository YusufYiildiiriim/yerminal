import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CSSProperties } from "react";

const xterm = vi.hoisted(() => ({
  instance: null as null | { options: Record<string, unknown>; addons: unknown[] },
}));

const webgl = vi.hoisted(() => ({
  addons: [] as Array<{ dispose: ReturnType<typeof vi.fn>; loseContext: () => void }>,
  constructError: undefined as Error | undefined,
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    addons: unknown[] = [];
    cols = 80;
    rows = 24;
    constructor(options?: Record<string, unknown>) { this.options = { ...(options ?? {}) }; xterm.instance = this; }
    loadAddon(addon: unknown) { this.addons.push(addon); }
    open() {}
    writeln() {}
    write() {}
    focus() {}
    onData() {}
    dispose() {}
    attachCustomKeyEventHandler() {}
    hasSelection() { return false; }
    getSelection() { return ""; }
    clearSelection() {}
    paste() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class FakeWebglAddon {
    readonly dispose = vi.fn();
    private readonly listeners: Array<() => void> = [];
    constructor() {
      if (webgl.constructError) throw webgl.constructError;
      webgl.addons.push(this as unknown as (typeof webgl.addons)[number]);
    }
    onContextLoss(listener: () => void) { this.listeners.push(listener); return { dispose: () => {} }; }
    loseContext() { for (const listener of this.listeners) listener(); }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../../src/features/terminal/terminalLinks", () => ({ registerUrlLinks: () => ({ dispose: () => {} }) }));

import { TerminalPane } from "../../src/features/terminal/TerminalPane";
import { webglRenderers } from "../../src/features/terminal/terminalRenderer";

function renderPane(id = "s1", style?: CSSProperties) {
  return render(
    <div className="app-shell" style={style}>
      <TerminalPane sessionId={id} shell="powershell" workingDirectory={null} active visible onFocus={() => {}} onExit={() => {}} />
    </div>,
  );
}

describe("terminal GPU rendering in panes", () => {
  beforeEach(() => {
    vi.stubGlobal("WebGL2RenderingContext", class {});
    webgl.addons.length = 0;
    webgl.constructError = undefined;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads the WebGL addon by default when WebGL2 is available", () => {
    renderPane();
    expect(webgl.addons).toHaveLength(1);
    expect(xterm.instance!.addons).toContain(webgl.addons[0]);
    expect(webglRenderers.activeCount).toBe(1);
  });

  it("does not load the addon when GPU rendering is off", () => {
    renderPane("s1", { "--terminal-gpu-rendering": "off" } as CSSProperties);
    expect(webgl.addons).toHaveLength(0);
    expect(webglRenderers.activeCount).toBe(0);
  });

  it("disposes the open addon when the setting is turned off, and loads it again when turned on", async () => {
    const { container } = renderPane();
    const shell = container.querySelector(".app-shell") as HTMLElement;
    const instanceBefore = xterm.instance;

    shell.style.setProperty("--terminal-gpu-rendering", "off");
    await waitFor(() => expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1));
    expect(webglRenderers.activeCount).toBe(0);

    shell.style.setProperty("--terminal-gpu-rendering", "on");
    await waitFor(() => expect(webgl.addons).toHaveLength(2));
    expect(webglRenderers.activeCount).toBe(1);
    expect(xterm.instance).toBe(instanceBefore);
  });

  it("keeps the DOM renderer without throwing when the addon cannot be created", () => {
    webgl.constructError = new Error("no WebGL2 context");
    expect(() => renderPane()).not.toThrow();
    expect(screen.getByLabelText("Terminal s1")).toBeInTheDocument();
    expect(webglRenderers.activeCount).toBe(0);
  });

  it("disposes the addon on context loss and does not reload it on later appearance changes", async () => {
    const { container } = renderPane();
    const shell = container.querySelector(".app-shell") as HTMLElement;
    webgl.addons[0].loseContext();
    expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1);

    shell.style.setProperty("--terminal-scrollback", "1000");
    await waitFor(() => expect(xterm.instance!.options.scrollback).toBe(1000));
    expect(webgl.addons).toHaveLength(1);
    expect(webglRenderers.activeCount).toBe(0);
  });

  it("caps WebGL panes at 8, leaves the rest on DOM, and frees a slot on unmount", () => {
    const panes = Array.from({ length: 9 }, (_, index) => renderPane(`p${index}`));
    expect(webgl.addons).toHaveLength(8);
    expect(webglRenderers.activeCount).toBe(8);

    panes[0].unmount();
    expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1);
    expect(webglRenderers.activeCount).toBe(7);

    renderPane("late");
    expect(webgl.addons).toHaveLength(9);
    expect(webglRenderers.activeCount).toBe(8);
  });
});
