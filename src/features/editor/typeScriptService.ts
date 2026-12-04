const TYPESCRIPT_LANGUAGES = new Set(["typescript", "javascript"]);

/**
 * Starts Monaco's TypeScript worker only when a TypeScript or JavaScript model is actually opened.
 * `start` runs at most once; a failed start clears the memo so the next file may retry.
 * `attach` counts open TypeScript or JavaScript editors; `stop` runs when the last one closes.
 */
export function createTypeScriptService(start: () => Promise<void>, stop: () => void = () => {}) {
  let pending: Promise<void> | undefined;
  let openEditors = 0;
  return {
    ensureFor(languageId: string): Promise<void> | null {
      if (!TYPESCRIPT_LANGUAGES.has(languageId)) return null;
      return pending ??= start().catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
    },
    attach(languageId: string): () => void {
      if (!TYPESCRIPT_LANGUAGES.has(languageId)) return () => {};
      openEditors += 1;
      let attached = true;
      return () => {
        if (!attached) return;
        attached = false;
        openEditors -= 1;
        if (openEditors === 0) stop();
      };
    },
  };
}
