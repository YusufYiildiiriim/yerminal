import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHostedWindow } from "../../src/features/app-panel/useHostedWindow";

// The native window follows the stage's visual box (issue #108). A free card that moves because the stage
// shrank keeps its content box size, so the stage host itself must be observed, not only the content.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), isTauri: () => true }));

describe("hosted window follows the stage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("re-places when the stage host resizes, even when the content box keeps its size", () => {
    const observed: Element[] = [];
    class RecordingObserver {
      observe(element: Element) { observed.push(element); }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", RecordingObserver);
    const stage = document.createElement("div");
    const content = document.createElement("div");
    renderHook(() => useHostedWindow({
      visibleHere: true,
      inStage: true,
      tabDrag: false,
      width: 335,
      placementKey: "{\"mode\":\"free\"}",
      hostElement: () => content,
      currentRect: () => ({ x: 0, y: 0, width: 10, height: 10 }),
      stageElement: () => stage,
    }));
    expect(observed).toContain(content);
    expect(observed).toContain(stage);
  });
});
