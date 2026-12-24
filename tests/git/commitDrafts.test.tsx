import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommitBox } from "../../src/features/git/CommitBox";
import { clearCommittedDraft, getCommitDraft, setCommitDraft } from "../../src/features/git/commitDrafts";

afterEach(cleanup);

const box = (repoPath: string, onCommit: (message: string) => Promise<boolean> = vi.fn().mockResolvedValue(true)) =>
  <CommitBox repoPath={repoPath} stagedCount={1} busy={false} committing={false} onCommit={onCommit} />;
const textbox = () => screen.getByRole("textbox", { name: "Commit message" });
const type = (value: string) => fireEvent.change(textbox(), { target: { value } });

describe("Commit drafts are kept per repository", () => {
  it("restores each repository's own draft after the box is unmounted", () => {
    const first = render(box("/repo/a"));
    type("feat: a");
    first.unmount();
    const second = render(box("/repo/b"));
    expect(textbox()).toHaveValue("");
    second.unmount();
    render(box("/repo/a"));
    expect(textbox()).toHaveValue("feat: a");
  });

  it("keeps the draft when the commit fails", async () => {
    render(box("/repo/failed", vi.fn().mockResolvedValue(false)));
    type("fix: x");
    await act(async () => { fireEvent.keyDown(textbox(), { key: "Enter", ctrlKey: true }); });
    expect(textbox()).toHaveValue("fix: x");
    expect(getCommitDraft("/repo/failed")).toBe("fix: x");
  });

  it("clears the committed repository's draft even if another one is shown when the commit ends", async () => {
    let finish: (done: boolean) => void = () => {};
    const first = render(box("/repo/slow", () => new Promise<boolean>((resolve) => { finish = resolve; })));
    type("fix: slow");
    fireEvent.keyDown(textbox(), { key: "Enter", ctrlKey: true });
    first.unmount();
    setCommitDraft("/repo/other", "keep me");
    render(box("/repo/other"));
    await act(async () => { finish(true); });
    expect(getCommitDraft("/repo/slow")).toBe("");
    expect(textbox()).toHaveValue("keep me");
  });

  it("keeps a draft edited while the commit was running", () => {
    setCommitDraft("/repo/edited", "next message");
    clearCommittedDraft("/repo/edited", "old message");
    expect(getCommitDraft("/repo/edited")).toBe("next message");
  });
});
