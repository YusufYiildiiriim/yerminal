/** Terminal output over a per-session channel. Signatures only; behavior lands in the implementation commit. */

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

export async function attachTerminalOutput(_options: {
  sessionId: string;
  terminal: TerminalOutputWriter;
  deps?: TerminalOutputDeps;
}): Promise<TerminalOutputAttachment> {
  throw new Error("not implemented");
}
