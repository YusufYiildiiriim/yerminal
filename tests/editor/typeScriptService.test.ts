import { describe, expect, it, vi } from "vitest";
import { createTypeScriptService } from "../../src/features/editor/typeScriptService";

describe("TypeScript language service gate", () => {
  it("never starts for languages other than TypeScript and JavaScript", () => {
    const start = vi.fn(async () => {});
    const service = createTypeScriptService(start);
    expect(service.ensureFor("python")).toBeNull();
    expect(service.ensureFor("plaintext")).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it("starts once on the first TypeScript or JavaScript file and shares the start", async () => {
    const start = vi.fn(async () => {});
    const service = createTypeScriptService(start);
    await service.ensureFor("typescript");
    await service.ensureFor("javascript");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("keeps the worker while a TypeScript tab stays open", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const service = createTypeScriptService(async () => {}, stop, 30_000);
      service.syncOpenTabs(new Set(["ts-tab"]));
      service.syncOpenTabs(new Set(["ts-tab"]));
      vi.advanceTimersByTime(60_000);
      expect(stop).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("releases the worker after the idle delay once the last TypeScript or JavaScript tab closes", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const service = createTypeScriptService(async () => {}, stop, 30_000);
      service.syncOpenTabs(new Set(["ts-tab", "js-tab"]));
      service.syncOpenTabs(new Set(["js-tab"]));
      service.syncOpenTabs(new Set());
      vi.advanceTimersByTime(29_999);
      expect(stop).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(stop).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("cancels the pending release when a TypeScript tab opens again", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const service = createTypeScriptService(async () => {}, stop, 30_000);
      service.syncOpenTabs(new Set(["ts-tab"]));
      service.syncOpenTabs(new Set());
      vi.advanceTimersByTime(10_000);
      service.syncOpenTabs(new Set(["ts-tab"]));
      vi.advanceTimersByTime(60_000);
      expect(stop).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("does not release after dispose, even with a release pending", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const service = createTypeScriptService(async () => {}, stop, 30_000);
      service.syncOpenTabs(new Set(["ts-tab"]));
      service.syncOpenTabs(new Set());
      service.dispose();
      vi.advanceTimersByTime(30_000);
      expect(stop).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("never releases when no TypeScript tab was ever open", () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const service = createTypeScriptService(async () => {}, stop, 30_000);
      service.syncOpenTabs(new Set());
      vi.advanceTimersByTime(60_000);
      expect(stop).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("allows a retry after a failed start", async () => {
    const start = vi.fn().mockRejectedValueOnce(new Error("chunk unavailable")).mockResolvedValueOnce(undefined);
    const service = createTypeScriptService(start);
    await expect(service.ensureFor("typescript")).rejects.toThrow("chunk unavailable");
    await expect(service.ensureFor("typescript")).resolves.toBeUndefined();
    expect(start).toHaveBeenCalledTimes(2);
  });
});
