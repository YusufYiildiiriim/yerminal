import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStatusRefreshScheduler, STATUS_TIMEOUT_MESSAGE } from "../../src/features/git/statusRefreshScheduler";

type Deferred = { resolve: (value: string) => void; reject: (reason: unknown) => void };

function deferredReads() {
  const pending: Deferred[] = [];
  const read = vi.fn(() => new Promise<string>((resolve, reject) => { pending.push({ resolve, reject }); }));
  return { read, pending };
}

function setup() {
  const { read, pending } = deferredReads();
  const applied: string[] = [];
  const failed: string[] = [];
  const scheduler = createStatusRefreshScheduler<string>({
    read,
    apply: (value) => applied.push(value),
    fail: (message) => failed.push(message),
  });
  return { scheduler, read, pending, applied, failed };
}

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("status refresh scheduler", () => {
  it("coalesces a burst of watcher requests into one git_status call", async () => {
    const { scheduler, read, pending, applied } = setup();

    for (let i = 0; i < 5; i += 1) scheduler.request();
    expect(read).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(250);
    expect(read).toHaveBeenCalledTimes(1);

    pending[0].resolve("one");
    await settle();
    expect(applied).toEqual(["one"]);
    scheduler.dispose();
  });

  it("keeps at most one request in flight and one queued follow-up", async () => {
    const { scheduler, read, pending, applied } = setup();

    scheduler.requestNow();
    expect(read).toHaveBeenCalledTimes(1);

    scheduler.request();
    scheduler.request();
    scheduler.requestNow();
    await vi.advanceTimersByTimeAsync(250);
    expect(read).toHaveBeenCalledTimes(1);

    pending[0].resolve("first");
    await settle();
    expect(read).toHaveBeenCalledTimes(2);

    pending[1].resolve("second");
    await settle();
    expect(applied).toEqual(["first", "second"]);
    scheduler.dispose();
  });

  it("applies only the latest response when an older one resolves last", async () => {
    const { scheduler, read, pending, applied, failed } = setup();

    scheduler.requestNow();
    await vi.advanceTimersByTimeAsync(15000);
    expect(failed).toEqual([STATUS_TIMEOUT_MESSAGE]);

    scheduler.requestNow();
    expect(read).toHaveBeenCalledTimes(2);

    pending[1].resolve("newer");
    await settle();
    pending[0].resolve("older");
    await settle();

    expect(applied).toEqual(["newer"]);
    scheduler.dispose();
  });

  it("reports a timeout after about 15 s and recovers when a retry succeeds", async () => {
    const { scheduler, read, pending, applied, failed } = setup();

    scheduler.requestNow();
    await vi.advanceTimersByTimeAsync(14000);
    expect(failed).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(failed).toEqual([STATUS_TIMEOUT_MESSAGE]);

    scheduler.requestNow();
    expect(read).toHaveBeenCalledTimes(2);
    pending[1].resolve("fresh");
    await settle();
    expect(applied).toEqual(["fresh"]);
    scheduler.dispose();
  });

  it("applies a late response that arrives after the timeout when it is still the latest", async () => {
    const { scheduler, pending, applied, failed } = setup();

    scheduler.requestNow();
    await vi.advanceTimersByTimeAsync(15000);
    expect(failed).toEqual([STATUS_TIMEOUT_MESSAGE]);

    pending[0].resolve("late");
    await settle();
    expect(applied).toEqual(["late"]);
    scheduler.dispose();
  });

  it("reports a rejected read as a failure without a timeout", async () => {
    const { scheduler, pending, failed } = setup();

    scheduler.requestNow();
    pending[0].reject("fatal: index file is corrupt");
    await settle();
    expect(failed).toEqual(["fatal: index file is corrupt"]);
    scheduler.dispose();
  });

  it("drops pending work after dispose", async () => {
    const { scheduler, read, applied } = setup();

    scheduler.request();
    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(0);
    expect(applied).toEqual([]);
  });
});
