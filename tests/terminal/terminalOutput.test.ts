import { describe, expect, it, vi } from "vitest";
import {
  attachTerminalOutput,
  type TerminalOutputBatch,
  type TerminalOutputDeps,
  type TerminalOutputSnapshot,
} from "../../src/features/terminal/terminalOutput";

function harness() {
  let onBatch: ((batch: TerminalOutputBatch) => void) | null = null;
  let answerAttach: ((snapshot: TerminalOutputSnapshot) => void) | null = null;
  const channel = { id: 7 };
  const invoke = vi.fn((command: string) => {
    if (command === "attach_terminal_output") {
      return new Promise((resolve) => {
        answerAttach = resolve as (snapshot: TerminalOutputSnapshot) => void;
      });
    }
    return Promise.resolve(undefined);
  });
  const writes: Array<{ data: string; done: () => void }> = [];
  const terminal = {
    write: vi.fn((data: string, callback?: () => void) => {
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
    invoke,
    terminal,
    channel,
    writes,
    deps,
    deliver: (batch: TerminalOutputBatch) => onBatch?.(batch),
    answer: (snapshot: TerminalOutputSnapshot) => answerAttach?.(snapshot),
  };
}

const snapshot = (events: Array<[number, string]>): TerminalOutputSnapshot => ({
  throughSequence: events.length,
  events: events.map(([sequence, data]) => ({ sessionId: "s1", sequence, data })),
});

describe("terminal output channel", () => {
  it("replays the snapshot, then live batches, with no duplicate or gap", async () => {
    const h = harness();
    const attached = attachTerminalOutput({ sessionId: "s1", terminal: h.terminal, deps: h.deps });
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("attach_terminal_output", expect.objectContaining({ sessionId: "s1", onOutput: h.channel })));

    // A batch can reach the webview before the attach response that carries the snapshot.
    h.deliver({ bytes: 4, data: "live" });
    h.answer(snapshot([[1, "one "], [2, "two "]]));
    await attached;

    expect(h.terminal.write.mock.calls.map(([data]) => data)).toEqual(["one ", "two ", "live"]);
    h.deliver({ bytes: 5, data: "next" });
    expect(h.writes.at(-1)?.data).toBe("next");
    expect(h.terminal.write).toHaveBeenCalledTimes(4);
  });

  it("acknowledges a batch only after xterm has written it", async () => {
    const h = harness();
    const attached = attachTerminalOutput({ sessionId: "s1", terminal: h.terminal, deps: h.deps });
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("attach_terminal_output", expect.anything()));
    h.answer(snapshot([]));
    await attached;

    h.deliver({ bytes: 5, data: "hello" });
    expect(h.invoke).not.toHaveBeenCalledWith("ack_terminal_output", expect.anything());

    h.writes[0].done();
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("ack_terminal_output", { sessionId: "s1", channelId: 7, bytes: 5 }));
  });

  it("detaches on dispose once, and ignores output that arrives afterwards", async () => {
    const h = harness();
    const attached = attachTerminalOutput({ sessionId: "s1", terminal: h.terminal, deps: h.deps });
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("attach_terminal_output", expect.anything()));
    h.answer(snapshot([]));
    const attachment = await attached;

    attachment.dispose();
    attachment.dispose();
    const detaches = h.invoke.mock.calls.filter(([command]) => command === "detach_terminal_output");
    expect(detaches).toEqual([["detach_terminal_output", { sessionId: "s1", channelId: 7 }]]);

    h.deliver({ bytes: 4, data: "late" });
    expect(h.writes.map((write) => write.data)).not.toContain("late");
  });
});
