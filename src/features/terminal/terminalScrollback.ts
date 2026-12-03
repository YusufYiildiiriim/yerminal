/** Scrollback lines each terminal keeps by default. Existing users keep this value. */
export const DEFAULT_TERMINAL_SCROLLBACK = 10000;

/** Choices offered in Settings → Terminal → Scrollback. */
export const TERMINAL_SCROLLBACK_OPTIONS = [1000, 5000, 10000, 50000] as const;

/** Maps a stored or CSS value to a supported line count; anything else becomes the default. */
export function normalizeTerminalScrollback(value: unknown): number {
  return typeof value === "number" && (TERMINAL_SCROLLBACK_OPTIONS as readonly number[]).includes(value)
    ? value
    : DEFAULT_TERMINAL_SCROLLBACK;
}
