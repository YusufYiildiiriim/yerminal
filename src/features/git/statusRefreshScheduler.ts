/** Message shown when a git_status read does not answer within the timeout. */
export const STATUS_TIMEOUT_MESSAGE = "Git status is taking too long";

export type StatusRefreshOptions<T> = {
  /** Reads the current status from the backend. */
  read: () => Promise<T>;
  /** Receives a result only when it belongs to the latest request. */
  apply: (value: T) => void;
  /** Receives a read failure or a timeout, only for the latest request. */
  fail: (message: string) => void;
  /** Trailing debounce for request(). Default 200 ms. */
  debounceMs?: number;
  /** How long a read may stay unanswered before it counts as failed. Default 15 s. */
  timeoutMs?: number;
};

export type StatusRefreshScheduler = {
  /** Debounced refresh for watcher and focus triggers; a burst becomes one read. */
  request: () => void;
  /** Immediate refresh, for user actions and explicit retries. */
  requestNow: () => void;
  /** Cancels timers and ignores any later response. */
  dispose: () => void;
};

/**
 * Keeps one repository's git_status reads in order: at most one read is in flight, at most one
 * follow-up waits behind it, and only the latest request may change what is shown. A read that
 * times out is released so a retry can start, and its late answer is applied only if no newer
 * request has started since.
 */
export function createStatusRefreshScheduler<T>(options: StatusRefreshOptions<T>): StatusRefreshScheduler {
  const { read, apply, fail } = options;
  const debounceMs = options.debounceMs ?? 200;
  const timeoutMs = options.timeoutMs ?? 15000;

  let sequence = 0;
  let pendingId: number | null = null;
  let queued = false;
  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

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
    timeoutTimer = setTimeout(() => {
      if (id === sequence) fail(STATUS_TIMEOUT_MESSAGE);
      release(id);
    }, timeoutMs);
    read().then(
      (value) => {
        if (id === sequence && !disposed) apply(value);
        release(id);
      },
      (reason) => {
        if (id === sequence && !disposed) fail(String(reason));
        release(id);
      },
    );
  }

  return {
    request() {
      if (disposed) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        start();
      }, debounceMs);
    },
    requestNow() {
      if (disposed) return;
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
      start();
    },
    dispose() {
      disposed = true;
      clearTimeout(debounceTimer);
      clearTimeout(timeoutTimer);
    },
  };
}
