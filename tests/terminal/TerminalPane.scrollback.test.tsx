import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const xterm = vi.hoisted(() => ({
  options: null as Record<string, unknown> | null,
  instance: null as null | { options: Record<string, unknown> },
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    cols = 80;
    rows = 24;
    constructor(options?: Record<string, unknown>) { this.options = { ...(options ?? {}) }; xterm.instance = this; xterm.options = options ?? null; }
    loadAddon() {}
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
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../../src/features/terminal/terminalLinks", () => ({ registerUrlLinks: () => ({ dispose: () => {} }) }));

import { TerminalPane } from "../../src/features/terminal/TerminalPane";

describe("terminal scrollback in panes", () => {
  afterEach(cleanup);

  it("uses the default 10,000 lines when no scrollback variable is set", () => {
    render(<div className="app-shell"><TerminalPane sessionId="s1" shell="powershell" workingDirectory={null} active visible onFocus={() => {}} onExit={() => {}} /></div>);
    expect(xterm.instance!.options.scrollback).toBe(10000);
  });

  it("applies a changed scrollback to an already open terminal without remounting", async () => {
    const { container } = render(<div className="app-shell"><TerminalPane sessionId="s1" shell="powershell" workingDirectory={null} active visible onFocus={() => {}} onExit={() => {}} /></div>);
    const shell = container.querySelector(".app-shell") as HTMLElement;
    const instanceBefore = xterm.instance;

    shell.style.setProperty("--terminal-scrollback", "50000");
    await waitFor(() => expect(instanceBefore!.options.scrollback).toBe(50000));

    shell.style.setProperty("--terminal-scrollback", "1000");
    await waitFor(() => expect(instanceBefore!.options.scrollback).toBe(1000));
    expect(xterm.instance).toBe(instanceBefore);
  });
});
