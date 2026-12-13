import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog, type AppSettings } from "../../src/features/settings/SettingsDialog";

const settings: AppSettings = {
  theme: "ember",
  editorFontFamily: "Consolas, monospace",
  editorFontSize: 14,
  terminalFontFamily: "Consolas, monospace",
  terminalFontSize: 13,
  quickOpenScope: "active",
  rootFolderExpansion: "independent",
  autoSave: false,
  agentUsageEnabled: false,
};

describe("theme choice", () => {
  afterEach(cleanup);
  it("offers Ember as a selectable, pressed theme when it is the current one", () => {
    render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Ember" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Obsidian Atelier" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nordic Glass" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Foundry" })).toBeInTheDocument();
  });
});
