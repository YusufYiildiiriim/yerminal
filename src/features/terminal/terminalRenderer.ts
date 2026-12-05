import { WebglAddon } from "@xterm/addon-webgl";
import type { Terminal } from "@xterm/xterm";

/** Chromium and WebView2 keep about 16 live WebGL contexts and silently drop the oldest; stay well under that. */
export const MAX_WEBGL_RENDERERS = 8;

export type TerminalRendererHandle = {
  readonly disposed: boolean;
  /** Disposes the WebGL addon and frees its slot. The terminal falls back to the DOM renderer. Safe to call twice. */
  dispose(): void;
};

export type WebglRendererPoolOptions = { limit?: number; supported?: () => boolean };

export type WebglRendererPool = {
  /** Loads a WebGL addon into an opened terminal. Returns null (DOM renderer stays) when over the cap, unsupported or failing. */
  attach(terminal: Pick<Terminal, "loadAddon">): TerminalRendererHandle | null;
  readonly activeCount: number;
};

export function isWebglSupported(): boolean {
  return typeof WebGL2RenderingContext !== "undefined";
}

export function createWebglRendererPool(options: WebglRendererPoolOptions = {}): WebglRendererPool {
  const limit = options.limit ?? MAX_WEBGL_RENDERERS;
  const supported = options.supported ?? isWebglSupported;
  let active = 0;
  let warned = false;

  return {
    get activeCount() {
      return active;
    },
    attach(terminal) {
      if (active >= limit || !supported()) return null;
      let addon: WebglAddon | undefined;
      try {
        addon = new WebglAddon();
        terminal.loadAddon(addon);
      } catch (error) {
        try {
          addon?.dispose();
        } catch {
          // The addon never became usable; nothing else to release.
        }
        if (!warned) {
          warned = true;
          console.warn("WebGL terminal rendering unavailable, using the DOM renderer:", error);
        }
        return null;
      }
      const loaded = addon;
      active += 1;
      let disposed = false;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        active -= 1;
        try {
          loaded.dispose();
        } catch {
          // Already torn down by the browser; the slot is freed either way.
        }
      };
      loaded.onContextLoss(() => {
        // The browser lost the GL context. Drop WebGL for this pane for good; reloading would loop.
        dispose();
      });
      return {
        get disposed() {
          return disposed;
        },
        dispose,
      };
    },
  };
}

/** The renderer pool shared by every terminal pane. */
export const webglRenderers = createWebglRendererPool();
