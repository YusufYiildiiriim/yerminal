import { describe, expect, it } from "vitest";
import { layoutGraphLanes } from "../../src/features/git/graphLanes";

const c = (id: string, parents: string[]) => ({ id, parents });

describe("Git Graph lanes: one column per open line of history", () => {
  it("keeps a straight history on lane 0", () => {
    const rows = layoutGraphLanes([c("a", ["b"]), c("b", ["c"]), c("c", [])]);
    expect(rows.map((row) => row.lane)).toEqual([0, 0, 0]);
    expect(rows.map((row) => row.joins)).toEqual([[0], [0], []]);
  });

  it("opens a second lane at a merge and closes it where the lines meet", () => {
    // a merges b and c; both descend from d.
    const rows = layoutGraphLanes([c("a", ["b", "c"]), c("b", ["d"]), c("c", ["d"]), c("d", [])]);
    expect(rows[0]).toMatchObject({ lane: 0, joins: [0, 1] });
    expect(rows[1]).toMatchObject({ lane: 0, joins: [0] });
    expect(rows[2]).toMatchObject({ lane: 1, joins: [0] });
    expect(rows[3]).toMatchObject({ lane: 0, joins: [] });
    expect(rows[2].after).toEqual(["d", null]);
  });

  it("reports how many lanes are open at each row so the drawing can size itself", () => {
    const rows = layoutGraphLanes([c("a", ["b", "c"]), c("b", ["d"]), c("c", ["d"]), c("d", [])]);
    expect(rows[0].width).toBe(2);
    expect(rows[3].width).toBe(1);
  });
});
