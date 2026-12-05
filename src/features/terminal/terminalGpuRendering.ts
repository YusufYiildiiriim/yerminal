/** GPU (WebGL) terminal rendering is on for every terminal unless the user turns it off. */
export const DEFAULT_TERMINAL_GPU_RENDERING = true;

/** Maps a stored value to a boolean; anything that is not an explicit boolean becomes the default. */
export function normalizeTerminalGpuRendering(value: unknown): boolean {
  return typeof value === "boolean" ? value : DEFAULT_TERMINAL_GPU_RENDERING;
}
