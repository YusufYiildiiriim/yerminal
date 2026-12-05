import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { usePageVisible } from "../../src/shell/usePageVisible";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

afterEach(() => {
  cleanup();
  setVisibility("visible");
});

describe("usePageVisible", () => {
  it("reports the current visibility and follows visibilitychange", () => {
    setVisibility("visible");
    const { result } = renderHook(() => usePageVisible());
    expect(result.current).toBe(true);

    setVisibility("hidden");
    expect(result.current).toBe(false);

    setVisibility("visible");
    expect(result.current).toBe(true);
  });

  it("starts hidden when the document starts hidden", () => {
    setVisibility("hidden");
    const { result } = renderHook(() => usePageVisible());
    expect(result.current).toBe(false);
  });
});
