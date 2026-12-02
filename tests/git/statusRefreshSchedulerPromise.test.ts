import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStatusRefreshScheduler, GIT_BUSY_MESSAGE, type StatusFailKind } from "../../src/features/git/statusRefreshScheduler";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

type Deferred = { resolve: (value: string) => void; reject: (reason: unknown) => void };

function deferredReads() {
  const pending: Deferred[] = [];
  const read = vi.fn(() => new Promise<string>((resolve, reject) => { pending.push({ resolve, reject }); }));
  return { read, pending };
}

describe("requestNow promise", () => {
  it("resolves only after the refresh it started has been applied", async () => {
    const { read, pending } = deferredReads();
    const applied: string[] = [];
    const scheduler = createStatusRefreshScheduler<string>({ read, apply: (v) => applied.push(v), fail: () => {} });

    let done = false;
    const promise = scheduler.requestNow().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);

    pending[0].resolve("ok");
    await promise;
    expect(done).toBe(true);
    expect(applied).toEqual(["ok"]);
    scheduler.dispose();
  });

  it("also resolves when the refresh fails", async () => {
    const { read, pending } = deferredReads();
    const failed: string[] = [];
    const scheduler = createStatusRefreshScheduler<string>({ read, apply: () => {}, fail: (m) => failed.push(m) });

    const promise = scheduler.requestNow();
    pending[0].reject("fatal: boom");
    await expect(promise).resolves.toBeUndefined();
    expect(failed).toEqual(["fatal: boom"]);
    scheduler.dispose();
  });

  it("resolves a request made while a read is in flight only after the queued run settles", async () => {
    const { read, pending } = deferredReads();
    const scheduler = createStatusRefreshScheduler<string>({ read, apply: () => {}, fail: () => {} });

    const first = scheduler.requestNow();
    let secondDone = false;
    const second = scheduler.requestNow().then(() => { secondDone = true; });

    pending[0].resolve("one");
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(secondDone).toBe(false);

    pending[1].resolve("two");
    await second;
    expect(secondDone).toBe(true);
    scheduler.dispose();
  });
});

describe("busy rejections", () => {
  it("reports the Git busy message with the busy kind so the caller can keep it inline", async () => {
    const { read, pending } = deferredReads();
    const kinds: StatusFailKind[] = [];
    const scheduler = createStatusRefreshScheduler<string>({ read, apply: () => {}, fail: (_m, kind) => { kinds.push(kind); } });

    scheduler.requestNow();
    pending[0].reject(GIT_BUSY_MESSAGE);
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds).toEqual(["busy"]);
    scheduler.dispose();
  });
});
