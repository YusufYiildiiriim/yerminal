import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommitBox } from "../../src/features/git/CommitBox";
import { setCommitDraft } from "../../src/features/git/commitDrafts";

afterEach(() => {
  cleanup();
  setCommitDraft("/repo/keyboard", "");
});

describe("Commit box: Ctrl+Enter commits the message", () => {
  it("commits the staged changes on Ctrl+Enter when the message is filled", () => {
    const onCommit = vi.fn().mockResolvedValue(true);
    render(<CommitBox repoPath="/repo/keyboard" stagedCount={2} busy={false} committing={false} onCommit={onCommit} />);
    const box = screen.getByRole("textbox", { name: "Commit message" });
    expect(box).toHaveAttribute("placeholder", "Message (Ctrl+Enter to commit)");
    fireEvent.change(box, { target: { value: "fix: x" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledWith("fix: x");
  });

  it("does nothing on Ctrl+Enter while the message is empty", () => {
    const onCommit = vi.fn().mockResolvedValue(true);
    render(<CommitBox repoPath="/repo/keyboard" stagedCount={2} busy={false} committing={false} onCommit={onCommit} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Commit message" }), { key: "Enter", ctrlKey: true });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("labels the button with the staged count", () => {
    render(<CommitBox repoPath="/repo/keyboard" stagedCount={2} busy={false} committing={false} onCommit={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Commit 2 staged" })).toBeInTheDocument();
  });
});
