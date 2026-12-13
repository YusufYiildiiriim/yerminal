import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));

import { OutgoingCommits, OUTGOING_PAGE_SIZE } from "../../src/features/git/OutgoingCommits";

afterEach(cleanup);

function commits(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index).padStart(40, "0"),
    shortId: `c${String(index).padStart(6, "0")}`,
    message: `Outgoing ${index}`,
    author: "Test",
    timestamp: 1700000000 + index,
    parents: [],
    branches: [],
  }));
}

describe("Outgoing commits paging", () => {
  it("shows one page of commits and loads the next page on request", async () => {
    const user = userEvent.setup();
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(async (command: string) => (command === "git_outgoing_commits" ? commits(120) : undefined));
    render(<OutgoingCommits repoPath="C:/repo" refreshKey={0} onError={vi.fn()} onOpenFile={vi.fn()} />);

    const list = await screen.findByRole("list", { name: "Commits not pushed yet" });
    expect(OUTGOING_PAGE_SIZE).toBe(50);
    expect(within(list).getAllByRole("listitem")).toHaveLength(50);

    await user.click(screen.getByRole("button", { name: "Show more outgoing commits" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(100);

    await user.click(screen.getByRole("button", { name: "Show more outgoing commits" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(120);
    expect(screen.queryByRole("button", { name: "Show more outgoing commits" })).toBeNull();
  });

  it("shows no paging control when everything fits on one page", async () => {
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(async (command: string) => (command === "git_outgoing_commits" ? commits(3) : undefined));
    render(<OutgoingCommits repoPath="C:/repo" refreshKey={0} onError={vi.fn()} onOpenFile={vi.fn()} />);

    const list = await screen.findByRole("list", { name: "Commits not pushed yet" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Show more outgoing commits" })).toBeNull();
  });
});
