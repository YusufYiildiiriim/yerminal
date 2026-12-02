/** Message shown when a git_status read does not answer within the timeout. */
export const STATUS_TIMEOUT_MESSAGE = "Git status is taking too long";

/** The backend's answer when a Git read waited too long for its turn (git_gate.rs BUSY). */
export const GIT_BUSY_MESSAGE = "Git is busy, try again";

/**
 * "timeout" and "busy" stay inline (the error line and Try again); "error" is any other rejected
 * read, which the caller may also report as a toast.
 */
export type StatusFailKind = "timeout" | "busy" | "error";

export type StatusRefreshOptions<T> = {
  /** Reads the current status from the backend. */
  read: () => Promise<T>;
  /** Receives a result only when it belongs to the latest request. */
  apply: (value: T) => void;
  /** Receives a read failure or a timeout, only for the latest request. */
  fail: (message: string, kind: StatusFailKind) => void;
  /** Trailing debounce for request(). Default 200 ms. */
  debounceMs?: number;
  /** Longest a burst of request() calls may wait before it runs anyway. Default 1 s. */
  maxWaitMs?: number;
  /** How long a read may stay unanswered before it counts as failed. Default 15 s. */
  timeoutMs?: number;
};

export type StatusRefreshScheduler = {
  /** Debounced refresh for watcher and focus triggers; a burst becomes one read. */
  request: () => void;
  /**
   * Immediate refresh, for user actions and explicit retries. The promise resolves once the run
   * that covers this call has applied or failed, so callers can keep a busy flag until then.
   */
  requestNow: () => Promise<void>;
  /** Cancels timers and ignores any later response. */
  dispose: () => void;
};

/**
 * Keeps one repository's git_status reads in order: at most one read is in flight, at most one
 * follow-up waits behind it, and only the latest request may change what is shown. A read that
 * times out is released so a retry can start. Its late answer is applied only if no newer request
 * has started since, and a late rejection of a timed-out read is dropped.
 */
export function createStatusRefreshScheduler<T>(options: StatusRefreshOptions<T>): StatusRefreshScheduler {
  const { read, apply, fail } = options;
  const debounceMs = options.debounceMs ?? 200;
  const maxWaitMs = options.maxWaitMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 15000;

  let sequence = 0;
  let pendingId: number | null = null;
  let queued = false;
  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Set<number>();
  /** requestNow() resolvers waiting for the next run to start; that run settles them. */
  let waiters: Array<() => void> = [];

  const clearBurst = () => {
    clearTimeout(debounceTimer);
    clearTimeout(maxWaitTimer);
    debounceTimer = undefined;
    maxWaitTimer = undefined;
  };

  const release = (id: number) => {
    if (pendingId !== id) return;
    pendingId = null;
    clearTimeout(timeoutTimer);
    timeoutTimer = undefined;
    if (queued && !disposed) {
      queued = false;
      start();
    }
  };

  function start() {
    if (disposed) return;
    if (pendingId !== null) {
      queued = true;
      return;
    }
    const id = ++sequence;
    pendingId = id;
    const covered = waiters;
    waiters = [];
    const settleCovered = () => covered.forEach((resolve) => resolve());
    timeoutTimer = setTimeout(() => {
      timedOut.add(id);
      if (id === sequence) fail(STATUS_TIMEOUT_MESSAGE, "timeout");
      release(id);
      settleCovered();
    }, timeoutMs);
    read().then(
      (value) => {
        timedOut.delete(id);
        if (id === sequence && !disposed) apply(value);
        release(id);
        settleCovered();
      },
      (reason) => {
        const wasTimedOut = timedOut.delete(id);
        if (!wasTimedOut && id === sequence && !disposed) {
          const message = String(reason);
          fail(message, message === GIT_BUSY_MESSAGE ? "busy" : "error");
        }
        release(id);
        settleCovered();
      },
    );
  }

  const fireBurst = () => {
    clearBurst();
    start();
  };

  return {
    request() {
      if (disposed) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(fireBurst, debounceMs);
      if (maxWaitTimer === undefined) maxWaitTimer = setTimeout(fireBurst, maxWaitMs);
    },
    requestNow() {
      if (disposed) return Promise.resolve();
      clearBurst();
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
        start();
      });
    },
    dispose() {
      disposed = true;
      clearBurst();
      clearTimeout(timeoutTimer);
      const left = waiters;
      waiters = [];
      left.forEach((resolve) => resolve());
    },
  };
}
