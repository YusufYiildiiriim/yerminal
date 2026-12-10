import { describe, expect, it } from "vitest";
import { APP_ICONS, INITIALS_CHOICE, appIconById, railInitialsOf, readAppIcons, resolveAppMark, writeAppIcon } from "../../src/features/app-panel/appIcons";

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

describe("app mark priority", () => {
  const real = "data:image/png;base64,AAAA";

  it("a chosen mark wins over the app's own icon", () => {
    expect(resolveAppMark("music", real)).toEqual({ kind: "icon", icon: appIconById("music") });
  });

  it("without a choice the app's own icon is shown, else its initials", () => {
    expect(resolveAppMark(undefined, real)).toEqual({ kind: "image", src: real });
    expect(resolveAppMark(null, null)).toEqual({ kind: "initials" });
    expect(resolveAppMark(undefined, undefined)).toEqual({ kind: "initials" });
  });

  it("the initials choice hides the app's own icon", () => {
    expect(resolveAppMark(INITIALS_CHOICE, real)).toEqual({ kind: "initials" });
  });

  it("an unknown stored id falls back like no choice", () => {
    expect(resolveAppMark("nope", real)).toEqual({ kind: "image", src: real });
  });

  it("keeps the initials choice in storage and clears it back to the app's own icon", () => {
    const storage = memoryStorage();
    expect(writeAppIcon("yt", INITIALS_CHOICE, storage)).toEqual({ yt: INITIALS_CHOICE });
    expect(readAppIcons(storage)).toEqual({ yt: INITIALS_CHOICE });
    expect(writeAppIcon("yt", null, storage)).toEqual({});
  });
});
