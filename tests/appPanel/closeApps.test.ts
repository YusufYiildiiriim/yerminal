import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { afterEach } from "vitest";
import { choiceOutcome, hostedAppCount, hostedAppNames, planWindowClose } from "../../src/features/app-panel/closeApps";

// Hosted apps are listed by their saved name, not their raw id.
describe("hostedAppNames", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0)");
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(true);
  });

  it("names each hosted app by its saved name and falls back to the id", async () => {
    tauri.invoke.mockImplementation(async (command: string) => (command === "app_panel_state"
      ? { apps: ["x", "youtube"], active: "x", free: [] }
      : [{ id: "x", name: "Notes Web" }]));
    expect(await hostedAppNames()).toEqual(["Notes Web", "youtube"]);
    expect(tauri.invoke).toHaveBeenCalledWith("app_panel_apps_list");
  });
});

describe("hostedAppCount", () => {

  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0)");
    tauri.invoke.mockReset();
    tauri.isTauri.mockReturnValue(true);
  });

  it("counts the hosted apps the backend reports", async () => {
    tauri.invoke.mockResolvedValue({ apps: ["x", "youtube"], active: "x", free: [] });
    expect(await hostedAppCount()).toBe(2);
    expect(tauri.invoke).toHaveBeenCalledWith("app_panel_state");
  });

  it("is zero when nothing is hosted", async () => {
    tauri.invoke.mockResolvedValue({ apps: [], active: null, free: [] });
    expect(await hostedAppCount()).toBe(0);
  });

  it("is zero outside Tauri without asking the backend", async () => {
    tauri.isTauri.mockReturnValue(false);
    expect(await hostedAppCount()).toBe(0);
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it("is zero when the backend fails", async () => {
    tauri.invoke.mockRejectedValue(new Error("gone"));
    expect(await hostedAppCount()).toBe(0);
  });
});

describe("planWindowClose", () => {
  it("asks nothing when no hosted app, terminal or unsaved file is open", () => {
    expect(planWindowClose({ unsavedNames: [], runningTerminals: 0, hostedApps: 0 })).toEqual({ kind: "none" });
  });

  it("keeps the plain prompt when no hosted app is open", () => {
    const plan = planWindowClose({ unsavedNames: [], runningTerminals: 2, hostedApps: 0 });
    expect(plan.kind).toBe("plain");
    expect(plan.text).toContain("2 running terminal sessions");
  });

  it("shows the apps choice when at least one hosted app is open", () => {
    const plan = planWindowClose({ unsavedNames: [], runningTerminals: 0, hostedApps: 1 });
    expect(plan.kind).toBe("apps");
    expect(plan.text).toContain("1 hosted app is open");
  });

  it("covers terminals, unsaved changes and apps in one prompt", () => {
    const plan = planWindowClose({ unsavedNames: ["a.ts"], runningTerminals: 2, hostedApps: 3 });
    expect(plan.kind).toBe("apps");
    expect(plan.text).toContain("a.ts");
    expect(plan.text).toContain("2 running terminal sessions");
    expect(plan.text).toContain("3 hosted apps are open");
  });
});

describe("choiceOutcome", () => {
  it("Close apps closes the hosted windows, then yerminal exits", () => {
    expect(choiceOutcome("close-apps")).toEqual({ closeHosted: true, quit: true });
  });

  it("Keep apps open leaves the windows to be released and yerminal exits", () => {
    expect(choiceOutcome("keep-apps")).toEqual({ closeHosted: false, quit: true });
  });

  it("Cancel keeps yerminal and its hosted apps as they are", () => {
    expect(choiceOutcome("cancel")).toEqual({ closeHosted: false, quit: false });
  });
});

afterEach(() => vi.restoreAllMocks());

describe("non-Windows platforms", () => {
  it("never asks the backend about hosted apps", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
    tauri.invoke.mockReset();
    expect(await hostedAppNames()).toEqual([]);
    expect(await hostedAppCount()).toBe(0);
    expect(tauri.invoke).not.toHaveBeenCalled();
  });
});
