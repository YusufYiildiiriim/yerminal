import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeAddon = { dispose: ReturnType<typeof vi.fn>; loseContext: () => void };

const webgl = vi.hoisted(() => ({
  addons: [] as FakeAddon[],
  constructError: undefined as Error | undefined,
}));

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class FakeWebglAddon {
    readonly dispose = vi.fn();
    private readonly listeners: Array<() => void> = [];
    constructor() {
      if (webgl.constructError) throw webgl.constructError;
      webgl.addons.push(this as unknown as FakeAddon);
    }
    onContextLoss(listener: () => void) {
      this.listeners.push(listener);
      return { dispose: () => {} };
    }
    loseContext() {
      for (const listener of this.listeners) listener();
    }
  },
}));

import { createWebglRendererPool, MAX_WEBGL_RENDERERS } from "../../src/features/terminal/terminalRenderer";

function fakeTerminal(loadError?: Error) {
  return { loadAddon: vi.fn((_addon: unknown) => { if (loadError) throw loadError; }) };
}

const supported = () => true;

describe("terminal WebGL renderer pool", () => {
  beforeEach(() => {
    webgl.addons.length = 0;
    webgl.constructError = undefined;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads the WebGL addon when supported and under the cap", () => {
    const pool = createWebglRendererPool({ supported });
    const terminal = fakeTerminal();
    const handle = pool.attach(terminal as never);
    expect(handle).not.toBeNull();
    expect(webgl.addons).toHaveLength(1);
    expect(terminal.loadAddon).toHaveBeenCalledWith(webgl.addons[0]);
    expect(pool.activeCount).toBe(1);
  });

  it("returns null without creating an addon when WebGL2 is unsupported", () => {
    const pool = createWebglRendererPool({ supported: () => false });
    expect(pool.attach(fakeTerminal() as never)).toBeNull();
    expect(webgl.addons).toHaveLength(0);
  });

  it("keeps the DOM renderer without throwing when creating the addon fails, and warns once", () => {
    webgl.constructError = new Error("no WebGL2 context");
    const pool = createWebglRendererPool({ supported });
    expect(() => pool.attach(fakeTerminal() as never)).not.toThrow();
    expect(pool.attach(fakeTerminal() as never)).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(pool.activeCount).toBe(0);
  });

  it("keeps the DOM renderer when loading the addon fails and frees its slot", () => {
    const pool = createWebglRendererPool({ supported });
    expect(pool.attach(fakeTerminal(new Error("load failed")) as never)).toBeNull();
    expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1);
    expect(pool.activeCount).toBe(0);
  });

  it("disposes the addon on context loss and marks the handle disposed", () => {
    const pool = createWebglRendererPool({ supported });
    const handle = pool.attach(fakeTerminal() as never)!;
    webgl.addons[0].loseContext();
    expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1);
    expect(handle.disposed).toBe(true);
    expect(pool.activeCount).toBe(0);
  });

  it("respects the cap and frees a slot when a renderer is disposed", () => {
    const pool = createWebglRendererPool({ limit: 2, supported });
    const first = pool.attach(fakeTerminal() as never);
    pool.attach(fakeTerminal() as never);
    expect(pool.attach(fakeTerminal() as never)).toBeNull();
    expect(webgl.addons).toHaveLength(2);
    first!.dispose();
    expect(pool.activeCount).toBe(1);
    expect(pool.attach(fakeTerminal() as never)).not.toBeNull();
    expect(webgl.addons).toHaveLength(3);
  });

  it("disposes an addon only once", () => {
    const pool = createWebglRendererPool({ supported });
    const handle = pool.attach(fakeTerminal() as never)!;
    handle.dispose();
    handle.dispose();
    expect(webgl.addons[0].dispose).toHaveBeenCalledTimes(1);
    expect(pool.activeCount).toBe(0);
  });

  it("defaults to a cap of 8 WebGL renderers", () => {
    expect(MAX_WEBGL_RENDERERS).toBe(8);
    const pool = createWebglRendererPool({ supported });
    for (let index = 0; index < 9; index += 1) pool.attach(fakeTerminal() as never);
    expect(webgl.addons).toHaveLength(8);
  });
});
