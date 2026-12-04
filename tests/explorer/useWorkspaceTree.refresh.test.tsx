import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceTree } from "../../src/features/explorer/useWorkspaceTree";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => {
    mocks.handlers.set(event, handler);
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: async () => () => {} }),
}));

const root = "C:\\repo";
const src = `${root}\\src`;
const docs = `${root}\\docs`;

function listedPaths() {
  return mocks.invoke.mock.calls
    .filter(([command]) => command === "list_workspace_directory")
    .map(([, args]) => (args as { path: string }).path);
}

describe("workspace-fs-changed refresh", () => {
  afterEach(cleanup);

  it("re-reads only the expanded folders that contain a changed path", async () => {
    mocks.invoke.mockReset();
    mocks.invoke.mockImplementation(async (command: string, args?: { path?: string }) => {
      if (command !== "list_workspace_directory") return undefined;
      if (args?.path === root) return [
        { name: "src", path: src, isDir: true, size: null, extension: null },
        { name: "docs", path: docs, isDir: true, size: null, extension: null },
      ];
      if (args?.path === src) return [{ name: "lib.ts", path: `${src}\\lib.ts`, isDir: false, size: 1, extension: "ts" }];
      return [];
    });

    const { result } = renderHook(() => useWorkspaceTree({ folders: [root], activePath: root, collapseOtherFolders: false, refreshRequest: null }));
    await waitFor(() => expect(result.current.entriesByPath[root]).toBeDefined());
    act(() => result.current.toggleDirectory(root, src, root));
    await waitFor(() => expect(result.current.entriesByPath[src]).toBeDefined());
    act(() => result.current.toggleDirectory(root, docs, root));
    await waitFor(() => expect(result.current.entriesByPath[docs]).toBeDefined());
    await waitFor(() => expect(mocks.handlers.has("workspace-fs-changed")).toBe(true));

    mocks.invoke.mockClear();
    await act(async () => {
      mocks.handlers.get("workspace-fs-changed")?.({ payload: [`${src}\\new.ts`] });
      await new Promise((resolve) => setTimeout(resolve, 350));
    });

    expect(listedPaths()).toEqual([src]);
  });
});
