import { describe, expect, it } from "vitest";
import { dequeueFile, enqueueFiles } from "../../src/features/settings/externalChangeQueue";

describe("externalChangeQueue", () => {
  it("keeps arrival order and drops duplicates", () => {
    expect(enqueueFiles(["a.toml"], ["b.json", "a.toml", "b.json"])).toEqual(["a.toml", "b.json"]);
  });
  it("returns the same array when nothing is added", () => {
    const q = ["a.toml"];
    expect(enqueueFiles(q, ["a.toml", ""])).toBe(q);
  });
  it("removes a resolved file", () => {
    expect(dequeueFile(["a", "b"], "a")).toEqual(["b"]);
  });
});
