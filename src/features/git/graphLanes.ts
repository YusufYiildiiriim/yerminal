/** One commit as the lane layout reads it: its id and parent ids, newest first as git log lists them. */
export type LaneCommit = { id: string; parents: string[] };

/**
 * Where a commit sits in the Git Graph drawing.
 * - `lane`: the column of the commit's dot.
 * - `joins`: the columns its line continues into below the row (first parent first, then merged parents).
 * - `before` / `after`: the open lines above and below the row (null = a free column).
 * - `width`: how many columns the row needs, so the drawing can size itself.
 */
export type LaneRow = { id: string; lane: number; joins: number[]; before: (string | null)[]; after: (string | null)[]; width: number };

/**
 * Lays commits out in columns. A commit takes the column that was waiting for it; its first parent continues in
 * that column; each further parent (a merge) opens a column, or joins one already open. When two open lines reach
 * the same commit, the later column closes and joins the earlier one.
 */
export function layoutGraphLanes(commits: LaneCommit[]): LaneRow[] {
  const lanes: (string | null)[] = [];
  return commits.map((commit) => {
    const before = [...lanes];
    let lane = lanes.indexOf(commit.id);
    if (lane < 0) {
      lane = lanes.indexOf(null);
      if (lane < 0) { lanes.push(null); lane = lanes.length - 1; }
    }
    const joins: number[] = [];
    lanes[lane] = null;
    const [first, ...merged] = commit.parents;
    if (first !== undefined) {
      const open = lanes.indexOf(first);
      if (open >= 0) joins.push(open);
      else { lanes[lane] = first; joins.push(lane); }
    }
    for (const parent of merged) {
      const open = lanes.indexOf(parent);
      if (open >= 0) { joins.push(open); continue; }
      let slot = lanes.indexOf(null);
      if (slot < 0) { lanes.push(null); slot = lanes.length - 1; }
      lanes[slot] = parent;
      joins.push(slot);
    }
    const after = [...lanes];
    const used = [lane, ...joins, ...before.map((id, index) => (id === null ? -1 : index)), ...after.map((id, index) => (id === null ? -1 : index))];
    return { id: commit.id, lane, joins, before, after, width: Math.max(...used) + 1 };
  });
}
