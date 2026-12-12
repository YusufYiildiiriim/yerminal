import { useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { createTerminalInputQueue } from "./terminalInput";
import { registerUrlLinks } from "./terminalLinks";
import { openTerminalOutput, type TerminalOutputAttachment } from "./terminalOutput";
import { DEFAULT_TERMINAL_SCROLLBACK, normalizeTerminalScrollback } from "./terminalScrollback";
import { webglRenderers, type TerminalRendererHandle } from "./terminalRenderer";
import "@xterm/xterm/css/xterm.css";

type ShellKind = "powershell" | "bash" | "zsh";
type TerminalPaneProps = { sessionId: string; shell: ShellKind; profileId?: string; workingDirectory: string | null; active: boolean; visible: boolean; onLinkHint?: (message: string) => void; onFocus: (sessionId: string) => void; onExit: (sessionId: string, options?: TerminalExitOptions) => void; startCommand?: string; focusOnStart?: boolean };
// Run commands already written in this app run. A pane that mounts again for the same session must not run them twice.
const startCommandSent = new Set<string>();
/** startFailed: the shell could not start at all (not a process that ran and ended). */
// WebKitGTK rejects navigator.clipboard.readText, so go through the Tauri clipboard plugin and fall back to the web API only if it throws.
async function readClipboard(): Promise<string> {
  try { return (await readText()) ?? ""; } catch {
    try { return (await navigator.clipboard?.readText()) ?? ""; } catch { return ""; }
  }
}
async function writeClipboard(text: string): Promise<void> {
  try { await writeText(text); } catch { await navigator.clipboard?.writeText(text).catch(() => {}); }
}

export type TerminalExitOptions = { startFailed?: boolean };

export function TerminalPane({ sessionId, shell, profileId, workingDirectory, active, visible, onLinkHint, onFocus, onExit, startCommand, focusOnStart }: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const resizeSyncRef = useRef<() => void>(() => {});
  const activeRef = useRef(active);
  // "Focus after opening" off: the first focus this pane would take on open is skipped; later activations focus as usual.
  const suppressFocusRef = useRef(focusOnStart === false);
  const visibleRef = useRef(visible);
  const onLinkHintRef = useRef(onLinkHint);
  const onFocusRef = useRef(onFocus);
  const onExitRef = useRef(onExit);
  const linkHintShownRef = useRef(false);
  activeRef.current = active;
  visibleRef.current = visible;
  onLinkHintRef.current = onLinkHint;
  onFocusRef.current = onFocus;
  onExitRef.current = onExit;

  useEffect(() => {
    if (!hostRef.current) return;

    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Code", Consolas, monospace',
      fontSize: 13,
      scrollback: DEFAULT_TERMINAL_SCROLLBACK,
      // ConPTY re-emits lines itself on resize; tell xterm so it does not also reflow them (garbled or erased lines).
      ...(/Windows/i.test(navigator.userAgent) ? { windowsPty: { backend: "conpty" as const, buildNumber: 22621 } } : {}),
      allowProposedApi: false,
      theme: {
        background: "#101114",
        foreground: "#d7d7dc",
        cursor: "#b2a4ff",
        selectionBackground: "#51487a88",
        black: "#17181c",
        red: "#e07883",
        green: "#83c99b",
        yellow: "#d6b879",
        blue: "#83a9de",
        magenta: "#b89add",
        cyan: "#7fc5c4",
        white: "#d7d7dc",
        brightBlack: "#747780",
        brightRed: "#ef8994",
        brightGreen: "#91d5a8",
        brightYellow: "#e5c98a",
        brightBlue: "#91b7eb",
        brightMagenta: "#c5a9e9",
        brightCyan: "#8ed5d4",
        brightWhite: "#f1f1f4",
      },
    });
    let gpuRenderingWanted = true;
    const applyAppearance = () => {
      const host = hostRef.current;
      if (!host) return;
      const style = getComputedStyle(host);
      const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
      const fontSize = Number.parseFloat(value("--terminal-font-size", "13"));
      terminal.options.fontFamily = value("--terminal-font-family", '"Cascadia Code", Consolas, monospace');
      terminal.options.fontSize = Number.isFinite(fontSize) ? Math.min(32, Math.max(8, fontSize)) : 13;
      terminal.options.scrollback = normalizeTerminalScrollback(Number(value("--terminal-scrollback", "")));
      gpuRenderingWanted = value("--terminal-gpu-rendering", "on") !== "off";
      terminal.options.theme = {
        ...terminal.options.theme,
        background: value("--theme-terminal", "#101114"),
        foreground: value("--theme-text", "#d7d7dc"),
        cursor: value("--theme-accent", "#b2a4ff"),
      };
    };
    applyAppearance();
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(hostRef.current);
    terminalRef.current = terminal;
    fitRef.current = fit;
    const linkProvider = registerUrlLinks(terminal, {
      open: (url) => {
        if (isTauri()) {
          void openUrl(url).catch((error: unknown) => {
            onLinkHintRef.current?.(`Could not open link: ${String(error)}`);
          });
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      },
      hint: (message) => {
        if (linkHintShownRef.current) return;
        linkHintShownRef.current = true;
        onLinkHintRef.current?.(message);
      },
    });
    // Ctrl+Shift+C / Ctrl+Shift+V: copy / paste. Without this xterm turns Ctrl+Shift+C into ^C and interrupts the running process.
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown" || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return true;
      const key = event.key.toLowerCase();
      if (key === "c") {
        event.preventDefault();
        if (terminal.hasSelection()) void writeClipboard(terminal.getSelection());
        return false;
      }
      if (key === "v") {
        event.preventDefault();
        void readClipboard().then((text) => {
          if (text && !disposed) terminal.paste(text);
        });
        return false;
      }
      return true;
    });
    const handleFocus = () => onFocusRef.current(sessionId);
    hostRef.current.addEventListener("focusin", handleFocus);
    // Right-click does nothing: copy is Ctrl+Shift+C, paste is Ctrl+Shift+V (agent TUIs also paste on right-click themselves).
    // The event is still prevented and stopped so the webview menu and the pane menu stay out of the terminal body.
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    hostRef.current.addEventListener("contextmenu", handleContextMenu);

    let disposed = false;
    let outputAttachment: TerminalOutputAttachment | undefined;
    let ptyReady = false;
    let resizeInFlight = false;
    let inFlightPtySizeKey: string | null = null;
    let resizeTimer: number | null = null;
    let lastPtySize: string | null = null;
    let pendingPtySize: { cols: number; rows: number; key: string } | null = null;

    const readTerminalSize = () => {
      const cols = Math.max(2, terminal.cols);
      const rows = Math.max(2, terminal.rows);
      return { cols, rows, key: `${cols}x${rows}` };
    };

    const flushPtyResize = async () => {
      if (disposed || !ptyReady || resizeInFlight || !pendingPtySize) return;
      if (!visibleRef.current) {
        pendingPtySize = null;
        return;
      }
      const size = pendingPtySize;
      pendingPtySize = null;
      if (size.key === lastPtySize) return;
      resizeInFlight = true;
      inFlightPtySizeKey = size.key;
      try {
        await invoke("resize_terminal", { sessionId, cols: size.cols, rows: size.rows });
      } catch (error) {
        console.warn(`Could not resize terminal ${sessionId}:`, error);
      } finally {
        lastPtySize = size.key;
        resizeInFlight = false;
        inFlightPtySizeKey = null;
        if (!disposed && pendingPtySize && resizeTimer === null) {
          resizeTimer = window.setTimeout(() => {
            resizeTimer = null;
            void flushPtyResize();
          }, 90);
        }
      }
    };

    const hostHasSize = () => {
      const host = hostRef.current;
      return Boolean(host && host.clientWidth > 0 && host.clientHeight > 0);
    };

    const fitAndSchedulePtyResize = () => {
      if (disposed || !hostHasSize()) return;
      fit.fit();
      if (!visibleRef.current || !ptyReady || !isTauri()) return;
      const size = readTerminalSize();
      if (size.key === (resizeInFlight ? inFlightPtySizeKey : lastPtySize)) {
        pendingPtySize = null;
        if (resizeTimer !== null) window.clearTimeout(resizeTimer);
        resizeTimer = null;
        return;
      }
      if (pendingPtySize?.key === size.key) return;
      pendingPtySize = size;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        void flushPtyResize();
      }, 90);
    };
    resizeSyncRef.current = fitAndSchedulePtyResize;

    const initialize = async () => {
      if (!isTauri()) {
        terminal.writeln("Desktop runtime required. Launch this workspace with npm run tauri dev.");
        terminal.writeln("Rust and Cargo must be installed to start the Tauri application.");
        return;
      }
      fit.fit();
      const initialSize = readTerminalSize();
      try {
        if (profileId) {
          await invoke("create_agent_terminal", { sessionId, profileId, workingDirectory, cols: initialSize.cols, rows: initialSize.rows });
        } else {
          await invoke("create_terminal", { sessionId, shell, workingDirectory, cols: initialSize.cols, rows: initialSize.rows });
        }
      } catch (error) {
        terminal.writeln(`\r\n[terminal start error: ${String(error)}]`);
        onExitRef.current(sessionId);
        return;
      }
      if (disposed) return;
      ptyReady = true;
      lastPtySize = initialSize.key;
      fitAndSchedulePtyResize();
      // Opened before the attach resolves, so a pane disposed meanwhile still detaches its sink in order.
      const output = openTerminalOutput({
        sessionId,
        terminal,
        onExit: () => {
          terminal.writeln("\r\n[process exited]");
          onExitRef.current(sessionId);
        },
      });
      outputAttachment = output;
      try {
        await output.ready;
      } catch (error) {
        console.warn(`Could not attach terminal output for ${sessionId}:`, error);
      }
      if (disposed) return;
      if (startCommand && !startCommandSent.has(sessionId)) {
        startCommandSent.add(sessionId);
        try {
          await invoke<void>("write_terminal", { sessionId, data: startCommand + "\r" });
        } catch (error) {
          terminal.writeln(`\r\n[run command error: ${String(error)}]`);
        }
      }
      const queueInput = createTerminalInputQueue(
        (chunk) => invoke<void>("write_terminal", { sessionId, data: chunk }),
        (error) => terminal.writeln(`\r\n[terminal input error: ${String(error)}]`),
      );
      terminal.onData((data) => {
        void queueInput(data);
      });
      fitAndSchedulePtyResize();
    };
    void initialize().catch((error: unknown) => {
      terminal.writeln(`\r\n[terminal initialization error: ${String(error)}]`);
    });

    // WebGL is requested once per enabled period. A failed or lost addon is not retried until the setting is toggled again.
    let webglRequested = false;
    let renderer: TerminalRendererHandle | null = null;
    const syncRenderer = () => {
      if (disposed) return;
      if (!gpuRenderingWanted) {
        renderer?.dispose();
        renderer = null;
        webglRequested = false;
        return;
      }
      if (webglRequested) return;
      webglRequested = true;
      renderer = webglRenderers.attach(terminal);
    };
    syncRenderer();

    const resizeObserver = new ResizeObserver(() => {
      if (!visibleRef.current || disposed || !hostHasSize()) return;
      fitAndSchedulePtyResize();
    });
    resizeObserver.observe(hostRef.current);
    const appearanceRoot = hostRef.current.closest(".app-shell");
    const appearanceObserver = new MutationObserver(() => {
      if (disposed) return;
      applyAppearance();
      syncRenderer();
      if (visibleRef.current) fitAndSchedulePtyResize();
    });
    if (appearanceRoot) appearanceObserver.observe(appearanceRoot, { attributes: true, attributeFilter: ["style", "data-theme"] });

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      appearanceObserver.disconnect();
      linkProvider.dispose();
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      if (resizeSyncRef.current === fitAndSchedulePtyResize) resizeSyncRef.current = () => {};
      outputAttachment?.dispose();
      hostRef.current?.removeEventListener("focusin", handleFocus);
      hostRef.current?.removeEventListener("contextmenu", handleContextMenu);
      renderer?.dispose();
      renderer = null;
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, [sessionId, shell, profileId, workingDirectory]);

  useEffect(() => {
    if (!visible || !terminalRef.current || !fitRef.current) return;
    requestAnimationFrame(() => {
      resizeSyncRef.current();
      const terminal = terminalRef.current;
      if (terminal && isTauri() && activeRef.current) {
        if (suppressFocusRef.current) suppressFocusRef.current = false;
        else terminal.focus();
      }
    });
  }, [active, visible, sessionId]);

  return (
    <div className="terminal-instance" aria-label={`Terminal ${sessionId}`} hidden={!visible}>
      <div className="terminal-fit" ref={hostRef} />
    </div>
  );
}

export default TerminalPane;




