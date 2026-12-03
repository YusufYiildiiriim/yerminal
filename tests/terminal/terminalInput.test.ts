import { describe, expect, it } from "vitest";
import {
  createTerminalInputQueue,
  MAX_TERMINAL_INPUT_CHUNK_BYTES,
  splitTerminalInput,
} from "../../src/features/terminal/terminalInput";

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;
const MAX = MAX_TERMINAL_INPUT_CHUNK_BYTES;

describe("splitTerminalInput", () => {
  it("keeps small input as one chunk and sends nothing for empty input", () => {
    expect(splitTerminalInput("ls -la\r")).toEqual(["ls -la\r"]);
    expect(splitTerminalInput("")).toEqual([]);
  });

  it("uses a 64 KiB chunk limit", () => {
    expect(MAX).toBe(64 * 1024);
  });

  it("splits ASCII input at exactly the byte limit", () => {
    const input = "a".repeat(MAX * 2 + 10);
    const chunks = splitTerminalInput(input);
    expect(chunks.map(byteLength)).toEqual([MAX, MAX, 10]);
  });

  it("keeps every chunk within the byte limit and the concatenation equal to the input", () => {
    const input = "ş€😀a中".repeat(30_000);
    const chunks = splitTerminalInput(input);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(byteLength(chunk)).toBeLessThanOrEqual(MAX);
    }
    expect(chunks.join("")).toBe(input);
  });

  it("never splits a 4-byte emoji across chunks", () => {
    // 65534 ASCII bytes put the first emoji across the 64 KiB boundary.
    const input = "a".repeat(MAX - 2) + "😀😀" + "b".repeat(10);
    const chunks = splitTerminalInput(input);
    expect(chunks.join("")).toBe(input);
    expect(chunks[0]).toBe("a".repeat(MAX - 2));
    for (const chunk of chunks) {
      expect(chunk).not.toMatch(/[\uD800-\uDBFF]$/);
      expect(chunk).not.toMatch(/^[\uDC00-\uDFFF]/);
    }
  });

  it("keeps 2-byte and 3-byte characters intact at the boundary", () => {
    const input = "a".repeat(MAX - 1) + "ş" + "€" + "x";
    const chunks = splitTerminalInput(input);
    expect(chunks.join("")).toBe(input);
    expect(chunks.map(byteLength)).toEqual([MAX - 1, 2 + 3 + 1]);
  });

  it("counts 4-byte emoji as four bytes each", () => {
    const emoji = "😀";
    const input = emoji.repeat(MAX / 4 + 1);
    const chunks = splitTerminalInput(input);
    expect(chunks.map(byteLength)).toEqual([MAX, 4]);
    expect(chunks.join("")).toBe(input);
  });
});

describe("createTerminalInputQueue", () => {
  it("sends chunks one at a time, in order, across separate inputs", async () => {
    const sent: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const enqueue = createTerminalInputQueue(
      async (chunk) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 0));
        sent.push(chunk);
        inFlight -= 1;
      },
      () => {},
    );

    const first = "a".repeat(MAX + 5);
    const second = "tail";
    enqueue(first);
    await enqueue(second);

    expect(sent.join("")).toBe(first + second);
    expect(sent).toEqual([...splitTerminalInput(first), second]);
    expect(maxInFlight).toBe(1);
  });

  it("stops the rest of a paste after an error and reports the error once", async () => {
    const sent: string[] = [];
    const errors: unknown[] = [];
    const failure = new Error("write failed");
    const enqueue = createTerminalInputQueue(
      async (chunk) => {
        if (sent.length === 1) throw failure;
        sent.push(chunk);
      },
      (error) => errors.push(error),
    );

    await enqueue("a".repeat(MAX * 3));

    expect(sent).toHaveLength(1);
    expect(errors).toEqual([failure]);
  });

  it("still sends later inputs after a failed paste", async () => {
    const sent: string[] = [];
    let fail = true;
    const enqueue = createTerminalInputQueue(
      async (chunk) => {
        if (fail) throw new Error("write failed");
        sent.push(chunk);
      },
      () => {},
    );

    await enqueue("a".repeat(MAX * 2));
    fail = false;
    await enqueue("next");

    expect(sent).toEqual(["next"]);
  });

  it("keeps later input flowing when the error handler itself throws", async () => {
    const sent: string[] = [];
    let fail = true;
    const enqueue = createTerminalInputQueue(
      async (chunk) => {
        if (fail) throw new Error("write failed");
        sent.push(chunk);
      },
      () => {
        throw new Error("display failed");
      },
    );

    await enqueue("first");
    fail = false;
    await enqueue("second");

    expect(sent).toEqual(["second"]);
  });
});
