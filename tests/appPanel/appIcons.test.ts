import { describe, expect, it } from "vitest";
import { APP_ICONS, appIconById, railInitialsOf, readAppIcons, writeAppIcon } from "../../src/features/app-panel/appIcons";

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set("yerminal.app-icons", initial);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe("railInitialsOf", () => {
  it("uses the first letter of a single word", () => {
    expect(railInitialsOf("YouTube")).toBe("Y");
    expect(railInitialsOf("x")).toBe("X");
  });

  it("uses each word's first letter, at most three", () => {
    expect(railInitialsOf("YouTube Music")).toBe("YM");
    expect(railInitialsOf("google  docs-viewer")).toBe("GD");
    expect(railInitialsOf("one two three four")).toBe("OTT");
  });

  it("falls back to a question mark for an empty name", () => {
    expect(railInitialsOf("   ")).toBe("?");
  });
});

describe("app icon storage", () => {
  it("offers several distinct icons", () => {
    expect(APP_ICONS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(APP_ICONS.map((icon) => icon.id)).size).toBe(APP_ICONS.length);
    expect(appIconById("music")?.label).toBe("Music");
    expect(appIconById("missing")).toBeUndefined();
    expect(appIconById(null)).toBeUndefined();
  });

  it("writes, reads back and clears an app's icon", () => {
    const storage = memoryStorage();
    expect(readAppIcons(storage)).toEqual({});
    expect(writeAppIcon("yt", "play", storage)).toEqual({ yt: "play" });
    expect(writeAppIcon("x", "chat", storage)).toEqual({ yt: "play", x: "chat" });
    expect(readAppIcons(storage)).toEqual({ yt: "play", x: "chat" });
    expect(writeAppIcon("yt", null, storage)).toEqual({ x: "chat" });
    expect(readAppIcons(storage)).toEqual({ x: "chat" });
  });

  it("ignores broken data and unknown icon ids", () => {
    expect(readAppIcons(memoryStorage("not json"))).toEqual({});
    expect(readAppIcons(memoryStorage(JSON.stringify({ yt: "play", bad: "nope", num: 3 })))).toEqual({ yt: "play" });
  });
});
