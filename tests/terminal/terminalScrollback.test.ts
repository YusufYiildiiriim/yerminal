import { describe, expect, it } from "vitest";
import { DEFAULT_TERMINAL_SCROLLBACK, TERMINAL_SCROLLBACK_OPTIONS, normalizeTerminalScrollback } from "../../src/features/terminal/terminalScrollback";

describe("terminal scrollback setting", () => {
  it("defaults to 10,000 lines and offers 1,000 / 5,000 / 10,000 / 50,000", () => {
    expect(DEFAULT_TERMINAL_SCROLLBACK).toBe(10000);
    expect([...TERMINAL_SCROLLBACK_OPTIONS]).toEqual([1000, 5000, 10000, 50000]);
  });

  it("keeps supported values", () => {
    for (const value of TERMINAL_SCROLLBACK_OPTIONS) {
      expect(normalizeTerminalScrollback(value)).toBe(value);
    }
  });

  it("maps missing, unsupported, or non-numeric stored values to the default", () => {
    for (const value of [undefined, null, "5000", NaN, Infinity, 0, -1, 2000, 100000, {}, true]) {
      expect(normalizeTerminalScrollback(value)).toBe(DEFAULT_TERMINAL_SCROLLBACK);
    }
  });
});
