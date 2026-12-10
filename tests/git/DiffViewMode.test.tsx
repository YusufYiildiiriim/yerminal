import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DiffView } from "../../src/features/git/DiffView";

const diff = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,2 @@",
  "-old line",
  "+new line",
  " keep",
  "@@ -10 +10 @@",
  "-x",
  "+y",
].join("\n");

const props = { diff, path: "src/a.ts", root: "C:/repo", staged: false, emptyMessage: "none" };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("Diff view: Side by side and Inline, hunk navigation, raw headers", () => {
  it("opens side by side by default for Changes and marks the segment", () => {
    render(<DiffView {...props} modeKey="changes" />);
    expect(screen.getByRole("button", { name: "Side by side" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Inline" })).toHaveAttribute("aria-pressed", "false");
  });

  it("opens inline by default for Git Graph", () => {
    render(<DiffView {...props} defaultMode="inline" modeKey="graph" />);
    expect(screen.getByRole("button", { name: "Inline" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("region", { name: "File diff" }).querySelector(".diff-view-lines.is-inline")).not.toBeNull();
  });

  it("switching to Inline shows one column and remembers the choice for that view", () => {
    render(<DiffView {...props} modeKey="changes" />);
    fireEvent.click(screen.getByRole("button", { name: "Inline" }));
    expect(screen.getByRole("region", { name: "File diff" }).querySelector(".diff-view-lines.is-inline")).not.toBeNull();
    expect(localStorage.getItem("yerminal.diff-mode.changes")).toBe("inline");
  });

  it("shows Hunk n of m and moves between hunks", () => {
    render(<DiffView {...props} modeKey="changes" />);
    const footer = screen.getByRole("contentinfo", { name: "Diff navigation" });
    expect(within(footer).getByText("Hunk 1 of 2")).toBeInTheDocument();
    fireEvent.click(within(footer).getByRole("button", { name: "Next hunk" }));
    expect(within(footer).getByText("Hunk 2 of 2")).toBeInTheDocument();
    fireEvent.click(within(footer).getByRole("button", { name: "Previous hunk" }));
    expect(within(footer).getByText("Hunk 1 of 2")).toBeInTheDocument();
  });

  it("keeps raw git headers closed until Raw headers is opened", () => {
    render(<DiffView {...props} modeKey="changes" />);
    expect(screen.queryByText("diff --git a/src/a.ts b/src/a.ts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Raw headers" }));
    expect(screen.getByText(/diff --git a\/src\/a.ts b\/src\/a.ts/)).toBeInTheDocument();
  });
});
