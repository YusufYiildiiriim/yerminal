import { Channel, invoke } from "@tauri-apps/api/core";

/** One message on the backend output channel. `bytes` is what the backend counts against its flow control. */
export type TerminalOutputBatch = { bytes: number; data: string; exited?: boolean };
export type TerminalOutputSnapshot = {
  throughSequence: number;
  /** The session process has ended; no exit message will follow on the channel. */
  exited?: boolean;
  events: Array<{ sessionId: string; sequence: number; data: string }>;
};
export type TerminalOutputWriter = { write(data: string, callback?: () => void): void };
export type TerminalOutputChannel = { id: number };
export type TerminalOutputDeps = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  createChannel: (onMessage: (batch: TerminalOutputBatch) => void) => TerminalOutputChannel;
};
/** `ready` settles once the replay is written; `dispose` detaches this pane, even if `ready` is still pending. */
export type TerminalOutputAttachment = { ready: Promise<void>; dispose(): void };

const ACK_RETRY_MIN_MS = 20;
const ACK_RETRY_MAX_MS = 500;

const tauriDeps: TerminalOutputDeps = {
  invoke: (command, args) => invoke(command, args),
  createChannel: (onMessage) => new Channel<TerminalOutputBatch>(onMessage),
};

/**
 * Attach and detach for one session run one at a time, in call order. Otherwise a
 * StrictMode remount can reach the backend out of order and leave the stale pane as the sink.
 */
const sessionQueues = new Map<string, Promise<unknown>>();
function inSessionOrder<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
  const run = (sessionQueues.get(sessionId) ?? Promise.resolve()).then(task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  sessionQueues.set(sessionId, settled);
  void settled.then(() => {
    if (sessionQueues.get(sessionId) === settled) sessionQueues.delete(sessionId);
  });
  return run;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens this pane's output channel now and queues its attach for the session. The
 * backend returns the history the pane must replay; live batches are written after it.
 * A batch can reach the webview before the attach response, so batches are held until
 * the replay is written. Each batch is acknowledged once xterm has written it, which
 * lets the backend pause the PTY reader when the terminal falls behind. A failed ack
 * stays owed and is retried until the pane is disposed. The exit message follows the
 * tail, so `onExit` runs only once the last output is written.
 */
export function openTerminalOutput({
  sessionId,
  terminal,
  deps = tauriDeps,
  onExit,
}: {
  sessionId: string;
  terminal: TerminalOutputWriter;
  deps?: TerminalOutputDeps;
  onExit?: () => void;
}): TerminalOutputAttachment {
  let replaying = true;
  let disposed = false;
  let exitReported = false;
  const held: TerminalOutputBatch[] = [];
  let ackBytes = 0;
  let ackRunning = false;

  const pumpAcks = async () => {
    if (ackRunning) return;
    ackRunning = true;
    let delay = ACK_RETRY_MIN_MS;
    try {
      while (ackBytes > 0 && !disposed) {
        const bytes = ackBytes;
        ackBytes = 0;
        try {
          await deps.invoke("ack_terminal_output", { sessionId, channelId: channel.id, bytes });
          delay = ACK_RETRY_MIN_MS;
        } catch {
          // The bytes stay owed: the backend keeps the PTY reader paused until they are acknowledged.
          ackBytes += bytes;
          await sleep(delay);
          delay = Math.min(delay * 2, ACK_RETRY_MAX_MS);
        }
      }
    } finally {
      ackRunning = false;
    }
  };

  const reportExit = () => {
    if (exitReported) return;
    exitReported = true;
    onExit?.();
  };

  const deliver = (batch: TerminalOutputBatch) => {
    if (batch.exited) {
      reportExit();
      return;
    }
    terminal.write(batch.data, () => {
      ackBytes += batch.bytes;
      void pumpAcks();
    });
  };

  const channel = deps.createChannel((batch) => {
    if (disposed) return;
    if (replaying) held.push(batch);
    else deliver(batch);
  });

  const ready = inSessionOrder(sessionId, () =>
    deps.invoke("attach_terminal_output", { sessionId, onOutput: channel }),
  ).then((response) => {
    replaying = false;
    if (disposed) {
      held.length = 0;
      return;
    }
    const snapshot = response as TerminalOutputSnapshot;
    for (const event of snapshot.events) terminal.write(event.data);
    for (const batch of held.splice(0)) deliver(batch);
    if (snapshot.exited) reportExit();
  });

  return {
    ready,
    dispose() {
      if (disposed) return;
      disposed = true;
      ackBytes = 0;
      void inSessionOrder(sessionId, () =>
        deps.invoke("detach_terminal_output", { sessionId, channelId: channel.id }),
      ).catch(() => {});
    },
  };
}

/** Opens the output channel and resolves once the replay is written. */
export async function attachTerminalOutput(options: Parameters<typeof openTerminalOutput>[0]): Promise<TerminalOutputAttachment> {
  const attachment = openTerminalOutput(options);
  await attachment.ready;
  return attachment;
}
