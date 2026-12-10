import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog, type AppSettings } from "../../src/features/settings/SettingsDialog";
import { SETTINGS_KEY, readAppSettings } from "../../src/features/settings/appSettings";

const settings: AppSettings = {
  theme: "obsidian",
  editorFontFamily: "Consolas, monospace",
  editorFontSize: 14,
  terminalFontFamily: "Consolas, monospace",
  terminalFontSize: 13,
  quickOpenScope: "active",
  rootFolderExpansion: "independent",
  autoSave: false,
  agentUsageEnabled: false,
};

describe("Apps per workspace setting", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("is off by default and reports a change as a boolean", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={onSettingsChange} onClose={vi.fn()} initialSection="apps" />);

    const toggle = screen.getByRole("checkbox", { name: "Apps per workspace" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...settings, appsPerWorkspace: true });
  });

  it("is read from storage only when stored as true", () => {
    expect(readAppSettings().appsPerWorkspace).toBe(false);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ appsPerWorkspace: "yes" }));
    expect(readAppSettings().appsPerWorkspace).toBe(false);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ appsPerWorkspace: true }));
    expect(readAppSettings().appsPerWorkspace).toBe(true);
  });
});
