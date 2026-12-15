import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DesignPane } from "../../src/features/design/DesignPane";
import type { useDesign } from "../../src/features/design/useDesign";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

vi.mock("../../src/features/design/useDesignHost", () => ({
  useDesignHost: () => ({
    capture: vi.fn().mockResolvedValue({ image: null, error: null }),
    interactStart: vi.fn().mockResolvedValue(undefined),
    interactEnd: vi.fn().mockResolvedValue({ image: null, error: null }),
    release: vi.fn().mockResolvedValue(undefined),
  }),
}));

function makeDesign(overrides: Partial<ReturnType<typeof useDesign>> = {}): ReturnType<typeof useDesign> {
  return {
    active: true,
    project: "C:/repo",
    rounds: [],
    highlight: null,
    message: null,
    target: null,
    focusTick: 0,
    setTarget: vi.fn(),
    setMessage: vi.fn(),
    setHighlight: vi.fn(),
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    send: vi.fn().mockResolvedValue(true),
    approve: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DesignPane header target display (#173)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("renders a read-only target label with no app selector and never fetches app_panel_apps_list", () => {
    const { rerender } = render(<DesignPane design={makeDesign({ target: null })} />);
    expect(screen.queryByRole("combobox", { name: "Design target" })).toBeNull();
    expect(document.querySelector(".design-target-name")?.textContent).toBe("No target");
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith("app_panel_apps_list");

    rerender(<DesignPane design={makeDesign({ target: { url: "http://localhost:5173/preview" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("localhost:5173");

    rerender(<DesignPane design={makeDesign({ target: { appId: "design-launch-1", launched: true, name: "MyApp" } })} />);
    expect(document.querySelector(".design-target-name")?.textContent).toBe("MyApp");
  });
});
