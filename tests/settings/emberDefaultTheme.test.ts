import { afterEach, describe, expect, it } from "vitest";
import { SETTINGS_KEY, readAppSettings } from "../../src/features/settings/appSettings";

afterEach(() => localStorage.clear());

function themeStored(raw: Record<string, unknown>) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(raw));
  return readAppSettings().theme;
}

describe("default theme", () => {
  it("is Ember for fresh settings", () => {
    expect(readAppSettings().theme).toBe("ember");
  });

  it("keeps a theme the user saved, including obsidian and the older presets", () => {
    expect(themeStored({ theme: "obsidian" })).toBe("obsidian");
    expect(themeStored({ theme: "nordic" })).toBe("nordic");
    expect(themeStored({ theme: "foundry" })).toBe("foundry");
    expect(themeStored({ theme: "ember" })).toBe("ember");
  });

  it("falls back to Ember for an unknown stored theme", () => {
    expect(themeStored({ theme: "neon" })).toBe("ember");
  });
});
