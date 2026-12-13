import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const xterm = vi.hoisted(() => ({
  instance: null as null | { focus: () => void },
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    cols = 80;
    rows = 24;
    constructor(options?: Record<string, unknown>) { this.options = { ...(options ?? {}) }; xterm.instance = this; }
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
const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri, Channel: class { id = 1; onmessage: unknown; constructor(onmessage?: unknown) { this.onmessage = onmessage; } } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../../src/features/terminal/terminalLinks", () => ({ registerUrlLinks: () => ({ dispose: () => {} }) }));

import { TerminalPane } from "../../src/features/terminal/TerminalPane";

// the run command from the new terminal dialog is written once the session is attached,
// and "Focus after opening" off keeps the keyboard where it was.
describe("TerminalPane start command and focus", () => {
  beforeEach(() => {
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(async (command: string) => (command === "attach_terminal_output" ? { events: [] } : undefined));
  });
  afterEach(cleanup);

  it("writes the run command to the new session once it is attached", async () => {
    render(<div className="app-shell"><TerminalPane sessionId="s9" shell="powershell" workingDirectory={null} active visible startCommand="npm test" onFocus={() => {}} onExit={() => {}} /></div>);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("write_terminal", { sessionId: "s9", data: "npm test\r" }));
  });

  it("writes nothing when no run command is given", async () => {
    render(<div className="app-shell"><TerminalPane sessionId="s9" shell="powershell" workingDirectory={null} active visible onFocus={() => {}} onExit={() => {}} /></div>);
    await waitFor(() => expect(tauri.invoke).toHaveBeenCalledWith("create_terminal", expect.anything()));
    expect(tauri.invoke).not.toHaveBeenCalledWith("write_terminal", expect.anything());
  });

  it("takes keyboard focus on open by default", async () => {
    const focus = vi.fn();
    render(<div className="app-shell"><TerminalPane sessionId="s9" shell="powershell" workingDirectory={null} active visible onFocus={() => {}} onExit={() => {}} /></div>);
    xterm.instance!.focus = focus;
    await waitFor(() => expect(focus).toHaveBeenCalled());
  });

  it("does not take keyboard focus on open when focusOnStart is false", async () => {
    const focus = vi.fn();
    render(<div className="app-shell"><TerminalPane sessionId="s9" shell="powershell" workingDirectory={null} active visible focusOnStart={false} onFocus={() => {}} onExit={() => {}} /></div>);
    xterm.instance!.focus = focus;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(focus).not.toHaveBeenCalled();
  });
});
