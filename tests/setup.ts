import { afterEach, vi } from "vitest";
import { disposeAllEditorTabModelsForTests } from "../src/features/editor/editorModelStore";
import "@testing-library/jest-dom/vitest";

export function createTauriMocks() {
  return {
    invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>) => undefined),
    isTauri: vi.fn(() => true),
    listen: vi.fn(async () => () => {}),
    open: vi.fn(async () => null),
    openUrl: vi.fn(async () => undefined),
    revealItemInDir: vi.fn(async () => undefined),
    onFocusChanged: vi.fn(async () => () => {}),
  };
}

afterEach(() => { disposeAllEditorTabModelsForTests(); });

Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

// jsdom has no ImageData (the still frame wraps its pixels in one before drawing).
if (typeof globalThis.ImageData === "undefined") {
  Object.defineProperty(globalThis, "ImageData", {
    configurable: true,
    value: class ImageData {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    },
  });
}

if (!HTMLElement.prototype.scrollIntoView) {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
}

vi.mock("../src/features/editor/MonacoCodeEditor", () => import("./editor/monacoMock"));
