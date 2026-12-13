import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { readAppIcons, writeAppIcon } from "../../src/features/app-panel/appIcons";
import { readDockPlacement, writeDockPlacement } from "../../src/features/app-panel/dockPrefs";
import { WORKSPACE_APPS_KEY, readWorkspaceApps } from "../../src/features/app-panel/workspaceApps";
import { useWorkspaceApps } from "../../src/features/app-panel/useWorkspaceApps";

type Props = { enabled: boolean; workspaceId: string | null; workspaceIds: string[] };

const mount = (initial: Props) => renderHook((props: Props) => useWorkspaceApps(props), { initialProps: initial });

describe("useWorkspaceApps", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the global marks and placement while the setting is off", () => {
    writeAppIcon("x", "chat");
    const { result, rerender } = mount({ enabled: false, workspaceId: "a", workspaceIds: ["a", "b"] });
    expect(result.current.scope).toBeNull();
    expect(result.current.icons).toEqual({ x: "chat" });

    act(() => result.current.setIcon("youtube", "play"));
    act(() => result.current.setPlacement({ mode: "full" }));
    rerender({ enabled: false, workspaceId: "b", workspaceIds: ["a", "b"] });
    expect(result.current.icons).toEqual({ x: "chat", youtube: "play" });
    expect(result.current.placement).toEqual({ mode: "full" });
    expect(readAppIcons()).toEqual({ x: "chat", youtube: "play" });
    expect(readDockPlacement()).toEqual({ mode: "full" });
    expect(localStorage.getItem(WORKSPACE_APPS_KEY)).toBeNull();
  });

  it("copies the global marks and placement to every workspace when turned on, then keeps them apart", () => {
    writeAppIcon("x", "chat");
    writeDockPlacement({ mode: "full" });
    const { result, rerender } = mount({ enabled: false, workspaceId: "a", workspaceIds: ["a", "b"] });
    rerender({ enabled: true, workspaceId: "a", workspaceIds: ["a", "b"] });

    const stored = readWorkspaceApps();
    expect(Object.keys(stored)).toEqual(["a", "b"]);
    expect(stored.b.icons).toEqual({ x: "chat" });
    expect(stored.b.placement).toEqual({ mode: "full" });
    expect(result.current.scope?.workspaceId).toBe("a");

    act(() => result.current.setIcon("x", "mail"));
    act(() => result.current.setPlacement({ mode: "panel" }));
    expect(result.current.icons).toEqual({ x: "mail" });
    rerender({ enabled: true, workspaceId: "b", workspaceIds: ["a", "b"] });
    expect(result.current.icons).toEqual({ x: "chat" });
    expect(result.current.placement).toEqual({ mode: "full" });
    // The global keys are left as they were while the setting is on.
    expect(readAppIcons()).toEqual({ x: "chat" });
  });

  it("starts a workspace made later from the global copy", () => {
    writeAppIcon("x", "chat");
    const { result, rerender } = mount({ enabled: true, workspaceId: "a", workspaceIds: ["a"] });
    act(() => result.current.setIcon("x", "mail"));
    rerender({ enabled: true, workspaceId: "c", workspaceIds: ["a", "c"] });
    expect(result.current.icons).toEqual({ x: "chat" });
    expect(readWorkspaceApps().c.icons).toEqual({ x: "chat" });
  });

  it("makes the active workspace's marks and placement global when turned off", () => {
    const { result, rerender } = mount({ enabled: true, workspaceId: "a", workspaceIds: ["a", "b"] });
    act(() => result.current.setIcon("x", "mail"));
    act(() => result.current.setPlacement({ mode: "full" }));
    rerender({ enabled: false, workspaceId: "a", workspaceIds: ["a", "b"] });

    expect(result.current.scope).toBeNull();
    expect(result.current.icons).toEqual({ x: "mail" });
    expect(readAppIcons()).toEqual({ x: "mail" });
    expect(readDockPlacement()).toEqual({ mode: "full" });
    expect(localStorage.getItem(WORKSPACE_APPS_KEY)).toBeNull();
  });
});
