import { describe, expect, it } from "vitest";
import { whatsNewRelease, type ReleaseNote } from "../../src/features/releaseNotes/releaseNotes";

const releases: ReleaseNote[] = [
  { version: "0.4.4", date: "2026-12-05", issues: [{ number: 8, title: "Running version" }] },
  { version: "0.4.5", date: null, issues: [{ number: 9, title: "Next version" }] },
  { version: "0.4.3", date: "2026-11-30", issues: [{ number: 7, title: "Older version" }] },
];

describe("whatsNewRelease", () => {
  it("returns the entry of the running version", () => {
    expect(whatsNewRelease(releases, "0.4.4")?.version).toBe("0.4.4");
  });

  it("falls back to the next unreleased entry when the running version is not listed", () => {
    expect(whatsNewRelease(releases, "0.4.9")?.version).toBe("0.4.5");
  });

  it("falls back to the newest entry when no entry is unreleased", () => {
    expect(whatsNewRelease([releases[0], releases[2]], "0.5.0")?.version).toBe("0.4.4");
  });

  it("returns null when there are no releases", () => {
    expect(whatsNewRelease([], "0.4.4")).toBeNull();
  });
});
