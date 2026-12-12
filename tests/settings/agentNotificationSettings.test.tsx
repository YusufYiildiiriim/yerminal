import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog, type AppSettings } from "../../src/features/settings/SettingsDialog";
import { readAppSettings, SETTINGS_KEY } from "../../src/features/settings/appSettings";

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

describe("Agent notification settings", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it.each([
    ["Agent notifications", "terminalAgentNotifications"],
    ["Detect idle agents (heuristic)", "terminalDetectIdleAgents"],
  ] as const)("%s is on by default and turning it off reports the change", async (label, key) => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={onSettingsChange} onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Terminal", exact: true }));

    const toggle = screen.getByRole("checkbox", { name: label });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...settings, [key]: false });
  });

  it("greys out idle detection while notifications are off", async () => {
    const user = userEvent.setup();
    render(<SettingsDialog settings={{ ...settings, terminalAgentNotifications: false }} shortcuts={[]} onSettingsChange={vi.fn()} onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Terminal", exact: true }));
    expect(screen.getByRole("checkbox", { name: "Detect idle agents (heuristic)" })).toBeDisabled();
  });

  it("keeps both on unless saved as off", () => {
    expect(readAppSettings()).toMatchObject({ terminalAgentNotifications: true, terminalDetectIdleAgents: true });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ terminalAgentNotifications: false, terminalDetectIdleAgents: "x" }));
    expect(readAppSettings()).toMatchObject({ terminalAgentNotifications: false, terminalDetectIdleAgents: true });
  });
});
