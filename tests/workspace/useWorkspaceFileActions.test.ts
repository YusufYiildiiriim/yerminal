import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async () => undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args), isTauri: () => true }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(async () => undefined) }));

import { useWorkspaceFileActions } from "../../src/features/workspace/useWorkspaceFileActions";

function setup() {
  const setWorkspaceFolderRefresh = vi.fn();
  const { result } = renderHook(() => useWorkspaceFileActions({
    activeTerminalWorkspace: undefined,
    setWorkspaceFolderRefresh,
    showToast: vi.fn(),
    startTerminal: vi.fn(async () => null),
    setTerminalViews: vi.fn(),
    lastTerminalGroupRef: { current: null },
    setActiveMainView: vi.fn(),
    removeWorkspaceFolder: vi.fn(),
  }));
  return { handle: result.current.handleFolderContextAction, setWorkspaceFolderRefresh };
}

afterEach(() => {
  invoke.mockClear();
});

describe("workspace new file and new folder actions", () => {
  it("never opens window.prompt for new file or new folder", () => {
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("typed");
    const { handle } = setup();
    const target = { root: "C:/repo", path: "C:/repo/src", isWorkspaceRoot: false };
    handle("new-file", target);
    handle("new-folder", target);
    expect(prompt).not.toHaveBeenCalled();
    prompt.mockRestore();
  });

  it("creates the file with the name carried by the target", async () => {
    const { handle } = setup();
    handle("new-file", { root: "C:/repo", path: "C:/repo/src", isWorkspaceRoot: false, name: "notes.md" });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("write_workspace_text_file", expect.objectContaining({ root: "C:/repo", expectedContent: "" })));
    expect(invoke.mock.calls[0]?.[1]).toMatchObject({ path: expect.stringMatching(/notes\.md$/) });
  });

  it("creates the folder with the name carried by the target", async () => {
    const { handle } = setup();
    handle("new-folder", { root: "C:/repo", path: "C:/repo", isWorkspaceRoot: true, name: "docs" });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("create_workspace_directory", expect.objectContaining({ root: "C:/repo" })));
  });

  it("does nothing without a name", () => {
    const { handle } = setup();
    handle("new-file", { root: "C:/repo", path: "C:/repo", isWorkspaceRoot: true });
    expect(invoke).not.toHaveBeenCalled();
  });
});
