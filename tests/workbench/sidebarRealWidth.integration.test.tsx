import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { SIDEBAR_CENTER_MIN_PERCENT, workspacePanelWidthPx } from "../../src/features/workspace/sidebarWidth";

// Mounts the real shell with layout stubs that follow the real box model: .shell-body has 8px padding, 8px gap and the
// 48px right rail around the PanelGroup (.workspace), and the resize handle is 8px. The Panel percents are of the group width minus handles.
const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(async () => undefined),
  isTauri: vi.fn(() => true),
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke, isTauri: tauriMocks.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: async () => () => {}, onCloseRequested: vi.fn(), destroy: async () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));

const HANDLE = 8;
const CHROME = 8 + 8 + 8 + 48; // shell-body padding both sides, gap before the rail, the rail itself
const realRect = HTMLElement.prototype.getBoundingClientRect;

function stubLayout(windowWidth: number, dockWidth: number) {
  const group = windowWidth - CHROME - (dockWidth > 0 ? dockWidth + 8 : 0);
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const width = this.classList.contains("workspace") ? group
      : this.classList.contains("resize-handle") ? HANDLE
      : this.classList.contains("app-panel") ? dockWidth
      : this.classList.contains("shell-body") ? windowWidth - 16
      : 0;
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, width, height: 0, toJSON() {} } as DOMRect;
  };
  return group - HANDLE;
}

function mount(windowWidth: number, dockWidth: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: windowWidth });
  const available = stubLayout(windowWidth, dockWidth);
  if (dockWidth > 0) localStorage.setItem("yerminal.app-panel", JSON.stringify({ open: true, width: dockWidth }));
  const { container } = render(<App />);
  const panel = container.querySelector(".tools-panel") as HTMLElement;
  const percent = Number.parseFloat(panel.style.flexGrow);
  return { px: percent * available / 100, available };
}

describe("sidebar real px width (#110)", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    HTMLElement.prototype.getBoundingClientRect = realRect;
    vi.unstubAllGlobals();
  });

  it.each([800, 1024, 1280, 1440, 1920])("opens at least 320 px with the dock closed at %i px", (width) => {
    const { px } = mount(width, 0);
    expect(px).toBeGreaterThanOrEqual(320);
    expect(px).toBeLessThanOrEqual(560.1);
  });

  it.each([1024, 1280, 1440, 1920])("opens at least 320 px with a 380 px dock open at %i px", (width) => {
    const { px } = mount(width, 380);
    expect(px).toBeGreaterThanOrEqual(320);
  });

  it("with the dock open at 800 px the sidebar yields to the center minimum instead of 320 px", () => {
    const { px, available } = mount(800, 380);
    expect(px).toBeGreaterThan(0);
    expect(px).toBeLessThan(320);
    expect(available - px).toBeGreaterThanOrEqual(available * SIDEBAR_CENTER_MIN_PERCENT / 100 - 0.1);
  });

  it("workspacePanelWidthPx is the group width minus its handles", () => {
    expect(workspacePanelWidthPx(728, [8])).toBe(720);
    expect(workspacePanelWidthPx(728, [])).toBe(728);
    expect(workspacePanelWidthPx(0, [8])).toBe(1);
  });
});
