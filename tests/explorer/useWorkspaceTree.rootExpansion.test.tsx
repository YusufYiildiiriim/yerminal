import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceTree } from "../../src/features/explorer/useWorkspaceTree";
import { readAppSettings, SETTINGS_KEY } from "../../src/features/settings/appSettings";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: async () => () => {} }) }));

const root = "C:\\repo";
const otherRoot = "D:\\other";
const sub = "\\\\?\\C:\\repo\\A";
const otherSub = "\\\\?\\D:\\other\\B";

function mockTree() {
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
    if (command !== "list_workspace_directory") return undefined;
    if (args?.path === root) return [{ name: "A", path: sub, isDir: true, size: null, extension: null }];
    if (args?.path === otherRoot) return [{ name: "B", path: otherSub, isDir: true, size: null, extension: null }];
    return [];
  });
}

async function openBothRootsAndSubfolders(collapseOtherFolders: boolean) {
  mockTree();
  const { result } = renderHook(() => useWorkspaceTree({ folders: [root, otherRoot], activePath: root, collapseOtherFolders, refreshRequest: null }));
  await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
  act(() => result.current.toggleDirectory(root, sub, root));
  await waitFor(() => expect(result.current.expandedPaths[sub]).toBe(true));
  act(() => result.current.toggleDirectory(otherRoot, otherRoot, null));
  await waitFor(() => expect(result.current.entriesByPath[otherRoot]).toBeDefined());
  return result;
}

describe("root folder expansion mode", () => {
  afterEach(() => { cleanup(); localStorage.clear(); });

  it("closes the first root when a second root opens (one at a time)", async () => {
    const result = await openBothRootsAndSubfolders(true);
    expect(result.current.expandedPaths[otherRoot]).toBe(true);
    expect(result.current.expandedPaths[root]).toBeFalsy();
    expect(result.current.expandedPaths[sub]).toBeFalsy();
  });

  it("keeps both roots open when they expand independently", async () => {
    const result = await openBothRootsAndSubfolders(false);
    expect(result.current.expandedPaths[otherRoot]).toBe(true);
    expect(result.current.expandedPaths[root]).toBe(true);
    expect(result.current.expandedPaths[sub]).toBe(true);
  });

  for (const collapseOtherFolders of [true, false]) {
    it(`expands subfolders independently inside a root (collapseOtherFolders=${collapseOtherFolders})`, async () => {
      const second = "\\\\?\\C:\\repo\\C";
      mocks.invoke.mockReset();
      mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
        if (command !== "list_workspace_directory") return undefined;
        if (args?.path === root) return [sub, second].map((path) => ({ name: path.split("\\").pop(), path, isDir: true, size: null, extension: null }));
        return [];
      });
      const { result } = renderHook(() => useWorkspaceTree({ folders: [root], activePath: root, collapseOtherFolders, refreshRequest: null }));
      await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
      act(() => result.current.toggleDirectory(root, sub, root));
      await waitFor(() => expect(result.current.expandedPaths[sub]).toBe(true));
      act(() => result.current.toggleDirectory(root, second, root));
      await waitFor(() => expect(result.current.expandedPaths[second]).toBe(true));
      expect(result.current.expandedPaths[sub]).toBe(true);
    });
  }
});

describe("rootFolderExpansion setting storage", () => {
  afterEach(() => localStorage.clear());

  it("defaults to one at a time and persists independent", () => {
    expect(readAppSettings().rootFolderExpansion).toBe("single");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ rootFolderExpansion: "independent" }));
    expect(readAppSettings().rootFolderExpansion).toBe("independent");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ rootFolderExpansion: "bogus" }));
    expect(readAppSettings().rootFolderExpansion).toBe("single");
  });
});
