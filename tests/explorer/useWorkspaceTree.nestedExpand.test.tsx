import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceTree } from "../../src/features/explorer/useWorkspaceTree";
import { isSameOrDescendantTreePath } from "../../src/features/explorer/workspaceTree";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onFocusChanged: async () => () => {} }) }));

// The workspace root is stored as picked; the backend returns canonical
// child paths, which on Windows carry the verbatim \\?\ prefix.
const root = "C:\\repo";
const first = "\\\\?\\C:\\repo\\Folder1";
const second = "\\\\?\\C:\\repo\\Folder1\\Folder2";

describe("tree path comparison", () => {
  it("treats verbatim Windows paths as the same folder", () => {
    expect(isSameOrDescendantTreePath(root, first)).toBe(true);
    expect(isSameOrDescendantTreePath("\\\\?\\C:\\repo", "C:\\repo\\Folder1")).toBe(true);
    expect(isSameOrDescendantTreePath("\\\\server\\share", "\\\\?\\UNC\\server\\share\\a")).toBe(true);
    expect(isSameOrDescendantTreePath(root, "\\\\?\\C:\\other")).toBe(false);
  });
});

describe("nested folder expansion", () => {
  afterEach(cleanup);

  for (const collapseOtherFolders of [false, true]) {
    it(`keeps the parent folders open when a child folder expands (collapseOtherFolders=${collapseOtherFolders})`, async () => {
      mocks.invoke.mockReset();
      mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
        if (command !== "list_workspace_directory") return undefined;
        if (args?.path === root) return [{ name: "Folder1", path: first, isDir: true, size: null, extension: null }];
        if (args?.path === first) return [{ name: "Folder2", path: second, isDir: true, size: null, extension: null }];
        return [];
      });

      const { result } = renderHook(() => useWorkspaceTree({ folders: [root], activePath: root, collapseOtherFolders, refreshRequest: null }));
      await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
      act(() => result.current.toggleDirectory(root, first, root));
      await waitFor(() => expect(result.current.entriesByPath[first]).toBeDefined());
      act(() => result.current.toggleDirectory(root, second, first));
      await waitFor(() => expect(result.current.entriesByPath[second]).toBeDefined());

      expect(result.current.expandedPaths[root]).toBe(true);
      expect(result.current.expandedPaths[first]).toBe(true);
      expect(result.current.expandedPaths[second]).toBe(true);
    });

    it(`keeps a sibling folder open when another one expands (collapseOtherFolders=${collapseOtherFolders})`, async () => {
      const third = "\\\\?\\C:\\repo\\Folder1\\Folder3";
      mocks.invoke.mockReset();
      mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
        if (command !== "list_workspace_directory") return undefined;
        if (args?.path === root) return [{ name: "Folder1", path: first, isDir: true, size: null, extension: null }];
        if (args?.path === first) return [second, third].map((path) => ({ name: path.split("\\").pop(), path, isDir: true, size: null, extension: null }));
        return [];
      });

      const { result } = renderHook(() => useWorkspaceTree({ folders: [root], activePath: root, collapseOtherFolders, refreshRequest: null }));
      await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
      act(() => result.current.toggleDirectory(root, first, root));
      await waitFor(() => expect(result.current.entriesByPath[first]).toBeDefined());
      act(() => result.current.toggleDirectory(root, second, first));
      await waitFor(() => expect(result.current.entriesByPath[second]).toBeDefined());
      act(() => result.current.toggleDirectory(root, third, first));
      await waitFor(() => expect(result.current.entriesByPath[third]).toBeDefined());

      expect(result.current.expandedPaths[second]).toBe(true);
      expect(result.current.expandedPaths[third]).toBe(true);
    });
  }

  it("closes the folders of the other workspace roots when collapseOtherFolders is on", async () => {
    const otherRoot = "D:\\other";
    const otherChild = "\\\\?\\D:\\other\\Sub";
    mocks.invoke.mockReset();
    mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
      if (command !== "list_workspace_directory") return undefined;
      if (args?.path === root) return [{ name: "Folder1", path: first, isDir: true, size: null, extension: null }];
      if (args?.path === otherRoot) return [{ name: "Sub", path: otherChild, isDir: true, size: null, extension: null }];
      return [];
    });

    const { result } = renderHook(() => useWorkspaceTree({ folders: [root, otherRoot], activePath: root, collapseOtherFolders: true, refreshRequest: null }));
    await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
    act(() => result.current.toggleDirectory(otherRoot, otherRoot, null));
    await waitFor(() => expect(result.current.entriesByPath[otherRoot]).toBeDefined());
    act(() => result.current.toggleDirectory(otherRoot, otherChild, otherRoot));
    await waitFor(() => expect(result.current.entriesByPath[otherChild]).toBeDefined());
    act(() => result.current.toggleDirectory(root, first, root));
    await waitFor(() => expect(result.current.expandedPaths[first]).toBe(true));

    expect(result.current.expandedPaths[root]).toBe(true);
    expect(result.current.expandedPaths[otherRoot]).toBeFalsy();
    expect(result.current.expandedPaths[otherChild]).toBeFalsy();
  });
});
