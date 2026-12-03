import { describe, expect, it } from "vitest";
import { DEFAULT_TERMINAL_GPU_RENDERING, normalizeTerminalGpuRendering } from "../../src/features/terminal/terminalGpuRendering";

describe("terminal GPU rendering setting", () => {
  it("is on by default", () => {
    expect(DEFAULT_TERMINAL_GPU_RENDERING).toBe(true);
  });

  it("keeps stored booleans", () => {
    expect(normalizeTerminalGpuRendering(true)).toBe(true);
    expect(normalizeTerminalGpuRendering(false)).toBe(false);
  });

  it("maps missing or non-boolean stored values to on", () => {
    for (const value of [undefined, null, "off", "false", 0, 1, {}]) {
      expect(normalizeTerminalGpuRendering(value)).toBe(true);
    }
  });
});
