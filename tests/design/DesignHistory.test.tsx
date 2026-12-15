import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DesignHistory } from "../../src/features/design/DesignHistory";
import type { Round } from "../../src/features/design/designTypes";

afterEach(cleanup);

describe("DesignHistory", () => {
  it("renders empty state when there are no rounds", () => {
    render(<DesignHistory rounds={[]} />);
    expect(screen.getByText("No past rounds yet.")).toBeTruthy();
  });

  it("lists rounds newest-first without mutating the input array", () => {
    const rounds: Round[] = [
      { n: 1, status: "resolved", items: [] },
      { n: 3, status: "open", items: [] },
      { n: 2, status: "approved", items: [] },
    ];
    render(<DesignHistory rounds={rounds} />);

    const headings = screen.getAllByRole("heading", { level: 4 }).map((el) => el.textContent);
    expect(headings).toEqual(["Round #3", "Round #2", "Round #1"]);
    expect(rounds.map((r) => r.n)).toEqual([1, 3, 2]);
  });

  it("renders status badges, done checkmarks, item ops/elements, comment/text summaries, target name, and resolution note", () => {
    const rounds: Round[] = [
      {
        n: 2,
        status: "resolved",
        created_at: "2026-04-10T09:00:00Z",
        resolved_at: "2026-04-10T10:30:00Z",
        target: { app_id: "notes", app_name: "Notes App", title: "Notes" },
        note: "Applied spacing and copy updates.",
        items: [
          { id: "i1", op: "move", el: "E1", dx: 4, dy: -2, status: "done", comment: "Nudge header" },
          { id: "i2", op: "text", el: "E2", from: "Save", to: "Publish", status: "open" },
        ],
      },
      {
        n: 1,
        status: "open",
        created_at: "2026-04-09T08:15:00Z",
        target: { app_id: "fallback-id", title: "Window Title" },
        items: [
          { id: "i1", op: "comment", comment: "Increase contrast" },
        ],
      },
    ];

    const { container } = render(<DesignHistory rounds={rounds} />);

    const card2 = container.querySelector('[data-round="2"]') as HTMLElement;
    expect(card2).toBeTruthy();
    const status2 = within(card2).getByText("resolved");
    expect(status2.getAttribute("data-status")).toBe("resolved");
    expect(within(card2).getByText("Notes App")).toBeTruthy();
    expect(within(card2).getByText("Applied spacing and copy updates.")).toBeTruthy();

    const items2 = within(card2).getAllByRole("listitem");
    expect(items2).toHaveLength(2);
    expect(within(items2[0]).getByText("✓")).toBeTruthy();
    expect(within(items2[0]).getByText("move")).toBeTruthy();
    expect(within(items2[0]).getByText("E1")).toBeTruthy();
    expect(within(items2[0]).getByText("Nudge header")).toBeTruthy();

    expect(within(items2[1]).queryByText("✓")).toBeNull();
    expect(within(items2[1]).getByText("text")).toBeTruthy();
    expect(within(items2[1]).getByText("E2")).toBeTruthy();
    expect(within(items2[1]).getByText('"Save" → "Publish"')).toBeTruthy();

    const card1 = container.querySelector('[data-round="1"]') as HTMLElement;
    expect(card1).toBeTruthy();
    const status1 = within(card1).getByText("open");
    expect(status1.getAttribute("data-status")).toBe("open");
    expect(within(card1).getByText("Window Title")).toBeTruthy();
    expect(within(card1).getByText("Increase contrast")).toBeTruthy();
    expect(card1.querySelector(".design-history-note")).toBeNull();
  });

  it("falls back to target app_id when app_name and title are missing", () => {
    const rounds: Round[] = [
      {
        n: 4,
        status: "approved",
        target: { app_id: "calc-app" },
        items: [],
      },
    ];
    render(<DesignHistory rounds={rounds} />);
    expect(screen.getByText("calc-app")).toBeTruthy();
    expect(screen.getByText("approved").getAttribute("data-status")).toBe("approved");
  });
});
