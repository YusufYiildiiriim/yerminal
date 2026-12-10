import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { SyncBar } from "../../src/features/git/SyncBar";

/** The Git actions menu is opened from the sync bar inside the clipped Git panel, so it must render in the document body. */
describe("Git actions menu placement", () => {
  beforeEach(() => {
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(async (command: string) => (command === "git_remote_state"
      ? { branch: "develop", upstream: "origin/develop", ahead: 0, behind: 0, hasRemote: true }
      : undefined));
  });
  afterEach(cleanup);

  it("renders the ⋯ menu in the document body, outside the sync bar", async () => {
    const user = userEvent.setup();
    render(<SyncBar repoPath="C:/repo" refreshKey={0} onChanged={vi.fn()} onError={vi.fn()} view="list" onViewChange={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu");

    expect(document.body.contains(menu)).toBe(true);
    expect(menu.closest(".sync-bar")).toBeNull();
  });
});
