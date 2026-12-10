import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(async (command: string) => (command === "git_status" || command === "git_branches" ? [] : undefined)), isTauri: vi.fn(() => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { GitChanges } from "../../src/features/git/GitChanges";
import { matchesRepositoryQuery } from "../../src/features/git/repositoryEntries";

afterEach(() => cleanup());

const entries = ["C:\\work\\Alpha", "C:\\work\\beta", "C:\\code\\gamma"].map((root) => ({ path: root, info: { root, branch: "main", state: "clean" } })) as never;

function renderChanges() {
  return render(<GitChanges repoPaths={[]} shared={{ entries, refresh: () => {} }} onOpenRepository={() => {}} onOpenDiff={() => {}} onOpenFile={() => {}} onOpenCommitFile={() => {}} onError={() => {}} />);
}
const shown = () => [...document.querySelectorAll<HTMLElement>(".git-repository-slot")].filter((slot) => !slot.hidden).length;

describe("matchesRepositoryQuery", () => {
  it("ignores case, matches name or path, and treats blank as all", () => {
    expect(matchesRepositoryQuery("C:\\work\\Alpha", "ALP")).toBe(true);
    expect(matchesRepositoryQuery("C:\\work\\Alpha", "work")).toBe(true);
    expect(matchesRepositoryQuery("C:\\work\\Alpha", "zzz")).toBe(false);
    expect(matchesRepositoryQuery("C:\\work\\Alpha", "  ")).toBe(true);
  });
});

describe("repository search", () => {
  it("filters the list, clears with the button and Escape, and reports no matches", async () => {
    const user = userEvent.setup();
    renderChanges();
    const input = screen.getByRole("searchbox", { name: "Search repositories" });
    expect(shown()).toBe(3);

    await user.type(input, "ALPHA");
    expect(shown()).toBe(1);
    expect(screen.queryByText("No repositories match")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear repository search" }));
    expect(input).toHaveValue("");
    expect(shown()).toBe(3);

    await user.type(input, "code");
    expect(shown()).toBe(1);
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("");
    expect(shown()).toBe(3);

    await user.type(input, "nothing");
    expect(shown()).toBe(0);
    expect(screen.getByText("No repositories match")).toBeInTheDocument();
  });
});

describe("active repository", () => {
  const active = () => [...document.querySelectorAll<HTMLElement>(".git-repository-slot.is-active")];
  it("marks only the last clicked card and moves on the next click", async () => {
    const user = userEvent.setup();
    renderChanges();
    expect(active()).toHaveLength(0);
    const slots = document.querySelectorAll<HTMLElement>(".git-repository-slot");
    await user.click(within(slots[0]).getAllByRole("button")[0]);
    expect(active()).toEqual([slots[0]]);
    await user.click(within(slots[2]).getAllByRole("button")[0]);
    expect(active()).toEqual([slots[2]]);
  });
});
