import { cleanup, render, screen, within } from "@testing-library/react";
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

describe("DiffView header counts", () => {
  it("shows the added and removed line counts beside the file name", () => {
    render(<DiffView diff={diff} path="src/app.ts" root="C:\\repo" staged={false} />);
    const region = screen.getByRole("region", { name: "File diff" });

    const added = within(region).getByText("+2");
    const removed = within(region).getByText("−1");
    expect(added).toHaveClass("diff-view-stat", "added");
    expect(removed).toHaveClass("diff-view-stat", "removed");
  });

  it("omits a count when that kind of line is absent", () => {
    const addOnly = ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts", "@@ -1,1 +1,2 @@", " keep", "+new"].join("\n");
    render(<DiffView diff={addOnly} path="x.ts" root="C:\\repo" staged={false} />);
    const region = screen.getByRole("region", { name: "File diff" });

    expect(within(region).getByText("+1")).toBeInTheDocument();
    expect(within(region).queryByText(/^−/)).toBeNull();
  });
});
