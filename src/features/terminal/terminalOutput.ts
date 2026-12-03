import { Channel, invoke } from "@tauri-apps/api/core";

/** One message on the backend output channel. `bytes` is what the backend counts against its flow control. */
export type TerminalOutputBatch = { bytes: number; data: string };
export type TerminalOutputSnapshot = {
  throughSequence: number;
  events: Array<{ sessionId: string; sequence: number; data: string }>;
};
export type TerminalOutputWriter = { write(data: string, callback?: () => void): void };
export type TerminalOutputChannel = { id: number };
export type TerminalOutputDeps = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  createChannel: (onMessage: (batch: TerminalOutputBatch) => void) => TerminalOutputChannel;
};
export type TerminalOutputAttachment = { dispose(): void };

const tauriDeps: TerminalOutputDeps = {
  invoke: (command, args) => invoke(command, args),
  createChannel: (onMessage) => new Channel<TerminalOutputBatch>(onMessage),
};

/**
 * Attaches this pane to a session's output channel. The backend returns the history
 * the pane must replay; live batches are written after it. A batch can reach the
 * webview before the attach response, so batches are held until the replay is written.
 * Each batch is acknowledged once xterm has written it, which lets the backend pause
 * the PTY reader when the terminal falls behind.
 */
export async function attachTerminalOutput({
  sessionId,
  terminal,
  deps = tauriDeps,
}: {
  sessionId: string;
  terminal: TerminalOutputWriter;
  deps?: TerminalOutputDeps;
}): Promise<TerminalOutputAttachment> {
  let replaying = true;
  let disposed = false;
  const held: TerminalOutputBatch[] = [];
  let ackBytes = 0;
  let ackRunning = false;

  const pumpAcks = async () => {
    if (ackRunning) return;
    ackRunning = true;
    try {
      while (ackBytes > 0 && !disposed) {
        const bytes = ackBytes;
        ackBytes = 0;
        await deps.invoke("ack_terminal_output", { sessionId, channelId: channel.id, bytes }).catch(() => {});
      }
    } finally {
      ackRunning = false;
    }
  };

  const writeBatch = (batch: TerminalOutputBatch) => {
    terminal.write(batch.data, () => {
      ackBytes += batch.bytes;
      void pumpAcks();
    });
  };

  const channel = deps.createChannel((batch) => {
    if (disposed) return;
    if (replaying) held.push(batch);
    else writeBatch(batch);
  });

  const snapshot = (await deps.invoke("attach_terminal_output", { sessionId, onOutput: channel })) as TerminalOutputSnapshot;
  for (const event of snapshot.events) terminal.write(event.data);
  replaying = false;
  for (const batch of held.splice(0)) writeBatch(batch);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      ackBytes = 0;
      void deps.invoke("detach_terminal_output", { sessionId, channelId: channel.id }).catch(() => {});
    },
  };
}
