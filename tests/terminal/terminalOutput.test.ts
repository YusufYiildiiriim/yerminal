import { describe, expect, it, vi } from "vitest";
import {
  attachTerminalOutput,
  openTerminalOutput,
  type TerminalOutputBatch,
  type TerminalOutputDeps,
  type TerminalOutputSnapshot,
} from "../../src/features/terminal/terminalOutput";

/** Backend stand-in: every call waits until the test answers it. */
function manualInvoke() {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const waiting: Array<{ command: string; resolve: (value: unknown) => void }> = [];
  const invoke = vi.fn((command: string, args?: Record<string, unknown>) => new Promise((resolve) => {
    calls.push({ command, args });
    waiting.push({ command, resolve });
  }));
  /** Answers the oldest unanswered call to `command`. */
  const answer = (command: string, value: unknown = undefined) => {
    const index = waiting.findIndex((call) => call.command === command);
    const [call] = waiting.splice(index, 1);
    call.resolve(value);
  };
  return { invoke, calls, answer };
}

function pane(invoke: TerminalOutputDeps["invoke"], id: number) {
  let onBatch: ((batch: TerminalOutputBatch) => void) | null = null;
  const channel = { id };
  const log: string[] = [];
  const writes: Array<{ data: string; done: () => void }> = [];
  const terminal = {
    write: vi.fn((data: string, callback?: () => void) => {
      log.push(`write:${data}`);
      writes.push({ data, done: () => callback?.() });
    }),
  };
  const deps: TerminalOutputDeps = {
    invoke,
    createChannel: (handler) => {
      onBatch = handler;
      return channel;
    },
  };
  return {
    channel,
    terminal,
    writes,
    log,
    deps,
    deliver: (batch: TerminalOutputBatch) => onBatch?.(batch),
  };
}

const snapshot = (events: string[] = [], exited = false): TerminalOutputSnapshot => ({
  throughSequence: events.length,
  exited,
  events: events.map((data, index) => ({ sessionId: "s", sequence: index + 1, data })),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const attachCalls = (m: ReturnType<typeof manualInvoke>) =>
  m.calls.filter(({ command }) => command === "attach_terminal_output").length;

describe("terminal output channel", () => {
  it("replays the snapshot, then live batches, with no duplicate or gap", async () => {
    const m = manualInvoke();
    const p = pane(m.invoke, 7);
    const attached = attachTerminalOutput({ sessionId: "s-replay", terminal: p.terminal, deps: p.deps });
    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));

    // A batch can reach the webview before the attach response that carries the snapshot.
    p.deliver({ bytes: 4, data: "live", exited: false });
    m.answer("attach_terminal_output", snapshot(["one ", "two "]));
    await attached;

    expect(p.terminal.write.mock.calls.map(([data]) => data)).toEqual(["one ", "two ", "live"]);
    p.deliver({ bytes: 5, data: "next", exited: false });
    expect(p.writes.at(-1)?.data).toBe("next");
    expect(p.terminal.write).toHaveBeenCalledTimes(4);
  });

  it("acknowledges a batch only after xterm has written it", async () => {
    const m = manualInvoke();
    const p = pane(m.invoke, 7);
    const attached = attachTerminalOutput({ sessionId: "s-ack", terminal: p.terminal, deps: p.deps });
    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));
    m.answer("attach_terminal_output", snapshot());
    await attached;

    p.deliver({ bytes: 5, data: "hello", exited: false });
    expect(m.invoke).not.toHaveBeenCalledWith("ack_terminal_output", expect.anything());

    p.writes[0].done();
    await vi.waitFor(() => expect(m.invoke).toHaveBeenCalledWith("ack_terminal_output", { sessionId: "s-ack", channelId: 7, bytes: 5 }));
  });

  it("detaches on dispose once, and ignores output that arrives afterwards", async () => {
    const m = manualInvoke();
    const p = pane(m.invoke, 7);
    const attached = attachTerminalOutput({ sessionId: "s-dispose", terminal: p.terminal, deps: p.deps });
    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));
    m.answer("attach_terminal_output", snapshot());
    const attachment = await attached;

    attachment.dispose();
    attachment.dispose();
    // Detach is queued behind the session's attach, so it reaches the backend asynchronously.
    await vi.waitFor(() => expect(m.calls.at(-1)?.command).toBe("detach_terminal_output"));
    const detaches = m.calls.filter(({ command }) => command === "detach_terminal_output");
    expect(detaches).toEqual([{ command: "detach_terminal_output", args: { sessionId: "s-dispose", channelId: 7 } }]);

    p.deliver({ bytes: 4, data: "late", exited: false });
    expect(p.writes.map((write) => write.data)).not.toContain("late");
  });

  it("retries a failed ack until every acknowledged byte has reached the backend", async () => {
    let failures = 1;
    let acknowledged = 0;
    const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === "attach_terminal_output") return snapshot();
      if (command === "ack_terminal_output") {
        if (failures > 0) {
          failures -= 1;
          throw new Error("ipc lost");
        }
        acknowledged += Number(args?.bytes);
      }
      return undefined;
    });
    const p = pane(invoke, 8);
    await attachTerminalOutput({ sessionId: "s-ack-retry", terminal: p.terminal, deps: p.deps });

    p.deliver({ bytes: 5, data: "hello", exited: false });
    p.writes[0].done();
    await vi.waitFor(() => expect(acknowledged).toBe(5));
  });

  it("stops retrying a failed ack once the pane is disposed", async () => {
    let attempts = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === "attach_terminal_output") return snapshot();
      if (command === "ack_terminal_output") {
        attempts += 1;
        throw new Error("ipc lost");
      }
      return undefined;
    });
    const p = pane(invoke, 9);
    const attachment = await attachTerminalOutput({ sessionId: "s-ack-stop", terminal: p.terminal, deps: p.deps });

    p.deliver({ bytes: 5, data: "hello", exited: false });
    p.writes[0].done();
    await vi.waitFor(() => expect(attempts).toBeGreaterThan(1));
    attachment.dispose();
    const atDispose = attempts;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(attempts).toBe(atDispose);
  });

  it("serializes attach and detach per session, so a StrictMode remount keeps the last pane as the sink", async () => {
    const m = manualInvoke();
    const first = pane(m.invoke, 1);
    const second = pane(m.invoke, 2);
    // StrictMode: the first pane's effect is cleaned up before its attach resolves.
    const firstAttachment = openTerminalOutput({ sessionId: "s-strict", terminal: first.terminal, deps: first.deps });
    firstAttachment.dispose();
    const secondAttachment = openTerminalOutput({ sessionId: "s-strict", terminal: second.terminal, deps: second.deps });

    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));
    expect(m.calls.map(({ command }) => command)).toEqual(["attach_terminal_output"]);
    m.answer("attach_terminal_output", snapshot());

    // The first pane's detach must reach the backend before the second pane's attach.
    await vi.waitFor(() => expect(m.calls.at(-1)?.command).toBe("detach_terminal_output"));
    await sleep(20);
    expect(attachCalls(m)).toBe(1);
    m.answer("detach_terminal_output");

    await vi.waitFor(() => expect(attachCalls(m)).toBe(2));
    m.answer("attach_terminal_output", snapshot());
    await secondAttachment.ready;
    expect(m.calls.map(({ command }) => command)).toEqual([
      "attach_terminal_output",
      "detach_terminal_output",
      "attach_terminal_output",
    ]);
    expect(m.calls.filter(({ command }) => command === "attach_terminal_output").at(-1)?.args?.onOutput).toBe(second.channel);

    second.deliver({ bytes: 4, data: "live", exited: false });
    expect(second.writes.map((write) => write.data)).toEqual(["live"]);
    expect(first.writes).toEqual([]);
  });

  it("writes the tail before the exit line, which arrives on the channel", async () => {
    const m = manualInvoke();
    const p = pane(m.invoke, 4);
    const onExit = vi.fn(() => p.log.push("exit"));
    const attached = attachTerminalOutput({ sessionId: "s-exit", terminal: p.terminal, deps: p.deps, onExit });
    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));

    p.deliver({ bytes: 4, data: "tail", exited: false });
    p.deliver({ bytes: 0, data: "", exited: true });
    m.answer("attach_terminal_output", snapshot());
    await attached;

    expect(p.log).toEqual(["write:tail", "exit"]);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("reports an exit that ended before the attach, after the replayed output", async () => {
    const m = manualInvoke();
    const p = pane(m.invoke, 5);
    const onExit = vi.fn(() => p.log.push("exit"));
    const attached = attachTerminalOutput({ sessionId: "s-exit-early", terminal: p.terminal, deps: p.deps, onExit });
    await vi.waitFor(() => expect(attachCalls(m)).toBe(1));
    m.answer("attach_terminal_output", snapshot(["bye"], true));
    await attached;

    expect(p.log).toEqual(["write:bye", "exit"]);
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
