import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DiffView } from "../../src/features/git/DiffView";

afterEach(cleanup);

const diff = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1234567..abcdef0 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -4,2 +4,3 @@ function run()",
  " keep",
  "-old value",
  "+new value",
  "+second added value",
].join("\n");

const complexDiff = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1234567..abcdef0 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -2,8 +2,9 @@ first hunk context",
  " same line",
  "-const oldA = 1;",
  "-const oldB = 2;",
  "+const newA = 10;",
  "+const newB = 20;",
  "+const newC = 30;",
  " tail line",
  "@@ -30,3 +31,2 @@ second hunk context",
  " before second change",
  "-removed only",
  " after second change",
  "@@ -50,2 +51,2 @@ third hunk context",
  "-old final",
  "\\ No newline at end of file",
  "+new final",
  "\\ No newline at end of file",
  "@@ -60 +61 @@ header-shaped code",
  "--- old final header",
  "+++ new final header",
].join("\n");

describe("DiffView footer summary", () => {
  it("shows the caller's summary on the left of the footer and keeps the strip to the full path and counts", () => {
    render(<DiffView diff={diff} path="src/app.ts" root="C:/work/repo" staged={false} summary="main · 2 staged · 3 changed" />);
    const footer = screen.getByRole("contentinfo", { name: "Diff navigation" });
    expect(within(footer).getByText("main · 2 staged · 3 changed")).toBeInTheDocument();
    expect(screen.getByText("src/app.ts", { selector: ".diff-view-file" })).toBeInTheDocument();
  });
});

describe("DiffView", () => {
  it("preserves diff metadata and renders numbered additions and removals", () => {
    render(<DiffView diff={diff} path="src/app.ts" root="C:/work/repo" staged={false} />);

    expect(screen.getByText("src/app.ts")).toBeInTheDocument();
    expect(screen.queryByText("repo")).toBeNull();
    expect(screen.queryByText("Working Tree")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Raw headers" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/diff --git a\/src\/app\.ts/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText(/index 1234567\.\.abcdef0 100644/)).toBeVisible();
    const separator = screen.getByText("··· 3 unchanged lines");
    expect(separator.closest("[role=row]")).toHaveClass("hunk");
    expect(separator).toHaveAttribute("title", "@@ -4,2 +4,3 @@ function run()");
    expect(screen.queryByText(/^@@ /)).not.toBeInTheDocument();
    expect(screen.getByText("old value")).toBeInTheDocument();
    expect(screen.getByText("new value")).toBeInTheDocument();
    expect(screen.getByText("second added value")).toBeInTheDocument();
    expect(document.querySelectorAll(".diff-view-cell.added")).toHaveLength(2);
    expect(document.querySelector(".diff-view-cell.removed")).toBeInTheDocument();
  });

  it("aligns paired changes across multiple hunks and leaves unmatched sides empty", () => {
    render(<DiffView diff={complexDiff} path="src/app.ts" root="C:/work/repo" staged />);

    const rows = screen.getAllByRole("row");
    const paired = rows.find((row) => within(row).queryByText("const oldA = 1;"));
    expect(paired).toBeDefined();
    expect(within(paired!).getByText("const newA = 10;")).toBeInTheDocument();
    expect(within(paired!).getByText("const oldA = 1;")).toBeInTheDocument();
    expect(rows.filter((row) => row.classList.contains("hunk"))).toHaveLength(4);
    expect(rows.filter((row) => row.classList.contains("hunk")).map((row) => row.textContent)).toEqual(["··· 1 unchanged line", "··· 24 unchanged lines", "··· 17 unchanged lines", "··· 9 unchanged lines"]);

    const oldBRow = rows.find((row) => within(row).queryByText("const oldB = 2;"));
    expect(oldBRow).toHaveClass("has-removed");
    expect(within(oldBRow!).getByText("const newB = 20;")).toBeInTheDocument();
    const extraAddedRow = rows.find((row) => within(row).queryByText("const newC = 30;"));
    expect(extraAddedRow).toHaveClass("added-only");
    expect(within(extraAddedRow!).getByLabelText("No previous line")).toBeInTheDocument();
    const removedOnlyRow = rows.find((row) => within(row).queryByText("removed only"));
    expect(removedOnlyRow).toHaveClass("removed-only");
    expect(within(removedOnlyRow!).getByLabelText("No current line")).toBeInTheDocument();
    const noNewlineRow = rows.find((row) => within(row).queryByText("old final"));
    expect(noNewlineRow).toBeDefined();
    expect(within(noNewlineRow!).getByText("new final")).toBeInTheDocument();
    const noNewlineNotes = within(noNewlineRow!).getAllByText("\\ No newline at end of file");
    expect(noNewlineNotes).toHaveLength(2);
    expect(noNewlineNotes[0].closest(".diff-view-cell")).toHaveClass("removed");
    expect(noNewlineNotes[1].closest(".diff-view-cell")).toHaveClass("added");
    const headerShapedChange = rows.find((row) => within(row).queryByText("-- old final header"));
    expect(headerShapedChange).toBeDefined();
    expect(within(headerShapedChange!).getByText("++ new final header")).toBeInTheDocument();
  });

  it("shows the loading state without rendering stale diff rows", () => {
    render(<DiffView diff={diff} path="src/app.ts" root="C:/work/repo" staged loading />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading file changes");
    expect(screen.queryByText("new value")).not.toBeInTheDocument();
  });

  it("keeps an added file as right-only content and preserves binary metadata", () => {
    render(<DiffView diff={["diff --git a/data.bin b/data.bin", "new file mode 100644", "Binary files /dev/null and b/data.bin differ"].join("\n")} path="data.bin" root="repo" staged />);

    expect(screen.getByText("Binary files /dev/null and b/data.bin differ")).toBeInTheDocument();
    expect(screen.getByText("new file mode 100644")).toBeInTheDocument();
    expect(screen.queryByText("No diff available.")).not.toBeInTheDocument();
  });

  it("shows added and deleted file content on their existing side", () => {
    const added = ["diff --git a/new.ts b/new.ts", "new file mode 100644", "--- /dev/null", "+++ b/new.ts", "@@ -0,0 +1,2 @@", "+first", "+second"].join("\n");
    const deleted = ["diff --git a/gone.ts b/gone.ts", "deleted file mode 100644", "--- a/gone.ts", "+++ /dev/null", "@@ -1,2 +0,0 @@", "-first", "-second"].join("\n");

    const { rerender } = render(<DiffView diff={added} path="new.ts" root="repo" staged />);
    expect(screen.getByText("first").closest("[role=row]")).toHaveClass("added-only");
    expect(screen.getByText("second").closest("[role=row]")).toHaveClass("added-only");
    rerender(<DiffView diff={deleted} path="gone.ts" root="repo" staged={false} />);
    expect(screen.getByText("first").closest("[role=row]")).toHaveClass("removed-only");
    expect(screen.getByText("second").closest("[role=row]")).toHaveClass("removed-only");
  });

  it("keeps removed lines that start with dashes as removed rows inside a hunk", () => {
    const sqlDiff = [
      "diff --git a/schema.sql b/schema.sql",
      "--- a/schema.sql",
      "+++ b/schema.sql",
      "@@ -1,3 +1,1 @@",
      " select 1;",
      "--- legacy comment",
      "-- dash item",
    ].join("\n");
    render(<DiffView diff={sqlDiff} path="schema.sql" root="repo" staged={false} />);

    const sqlComment = screen.getByText("-- legacy comment");
    expect(sqlComment).toHaveAccessibleName("previous removed line");
    expect(sqlComment.closest("[role=row]")).toHaveClass("removed-only");
    expect(sqlComment.closest(".diff-view-cell")?.querySelector(".diff-view-number")).toHaveTextContent("2");
    const dashItem = screen.getByText("- dash item");
    expect(dashItem.closest("[role=row]")).toHaveClass("removed-only");
    expect(dashItem.closest(".diff-view-cell")?.querySelector(".diff-view-number")).toHaveTextContent("3");
    expect(document.querySelector(".diff-view-raw")).toBeNull();
  });

  it("restarts line numbering for each file in a multi-file diff", () => {
    const multiFile = [
      "diff --git a/first.ts b/first.ts",
      "--- a/first.ts",
      "+++ b/first.ts",
      "@@ -10,2 +10,2 @@",
      " first context",
      "-first old",
      "+first new",
      "diff --git a/second.ts b/second.ts",
      "--- a/second.ts",
      "+++ b/second.ts",
      "@@ -1 +1 @@",
      "-second old",
      "+second new",
    ].join("\n");
    render(<DiffView diff={multiFile} path="first.ts" root="repo" staged={false} />);

    const numberOf = (text: string) => screen.getByText(text).closest(".diff-view-cell")?.querySelector(".diff-view-number")?.textContent;
    expect(numberOf("first old")).toBe("11");
    expect(numberOf("first new")).toBe("11");
    expect(numberOf("second old")).toBe("1");
    expect(numberOf("second new")).toBe("1");
    // The second file's headers are metadata, not removed/added code rows.
    expect(document.querySelectorAll(".diff-view-cell.removed")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Raw headers" }));
    expect(screen.getByText(/--- a\/second\.ts/)).toBeInTheDocument();
  });

  it("shows no separator when a hunk starts right after the previous one or at the first line", () => {
    const fromTop = ["diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -1,2 +1,2 @@", " ---", "-", "+dddddd"].join("\n");
    render(<DiffView diff={fromTop} path="a.md" root="repo" staged={false} />);
    expect(document.querySelector(".diff-view-line.hunk")).toBeNull();
    const context = screen.getAllByText("---");
    expect(context).toHaveLength(2);
    expect(context[0].closest(".diff-view-cell")).toHaveClass("context");
    expect(screen.getByText("dddddd").closest(".diff-view-cell")).toHaveClass("added");
  });

  it("shows the empty state for a diff with no changes", () => {
    render(<DiffView diff="" path="empty.ts" root="repo" staged={false} />);
    expect(screen.getByText("No diff available.")).toBeInTheDocument();
  });
});
