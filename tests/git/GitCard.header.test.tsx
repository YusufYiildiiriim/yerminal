import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GitCard } from "../../src/features/git/GitCard";

afterEach(cleanup);

describe("Git Changes group header (reference: Staged (n) with inline -/+)", () => {
  it("shows the title with its count in parentheses, and the group action beside it", () => {
    render(<GitCard label="Staged changes" title="Staged" count={2} action={<button type="button" aria-label="Unstage all changes">−</button>}>
      <div>row</div>
    </GitCard>);
    const band = screen.getByRole("button", { name: /Staged \(2\)/ });
    expect(band).toHaveTextContent("Staged (2)");
    expect(screen.getByRole("button", { name: "Unstage all changes" })).toBeInTheDocument();
  });
});
