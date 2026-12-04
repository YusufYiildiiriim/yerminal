const TYPESCRIPT_LANGUAGES = new Set(["typescript", "javascript"]);

/**
 * Starts Monaco's TypeScript worker only when a TypeScript or JavaScript model is actually opened.
 * `start` runs at most once; a failed start clears the memo so the next file may retry.
 * `syncOpenTabs` receives the ids of open TypeScript or JavaScript tabs (not mounted editors), so switching
 * tabs never releases the worker. `stop` runs once the set has been empty for `idleMs`; a tab opening meanwhile cancels it.
 */
export function createTypeScriptService(start: () => Promise<void>, stop: () => void = () => {}, idleMs = 30_000) {
  let pending: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hadOpenTabs = false;
  return {
    ensureFor(languageId: string): Promise<void> | null {
      if (!TYPESCRIPT_LANGUAGES.has(languageId)) return null;
      return pending ??= start().catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
    },
    /** Cancels a pending release; used on unmount so a late timer cannot stop the worker. */
    dispose(): void {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      hadOpenTabs = false;
    },
    syncOpenTabs(openTabIds: ReadonlySet<string>): void {
      if (openTabIds.size > 0) {
        hadOpenTabs = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (!hadOpenTabs) return;
      hadOpenTabs = false;
      timer = setTimeout(() => {
        timer = null;
        stop();
      }, idleMs);
    },
  };
}
