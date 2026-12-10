import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsDialog, type AppSettings } from "../../src/features/settings/SettingsDialog";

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

describe("Terminal GPU rendering setting", () => {
  afterEach(cleanup);

  it("is on by default and reports a change as a boolean", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={onSettingsChange} onClose={vi.fn()} initialSection="terminal" />);

    const toggle = screen.getByRole("checkbox", { name: "GPU rendering" });
    expect(toggle).toBeChecked();
    expect(screen.getByText("Draw terminals with WebGL. Turn off if text looks wrong on your graphics card.")).toBeInTheDocument();

    await user.click(toggle);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...settings, terminalGpuRendering: false });
  });

  it("reflects a stored off value", () => {
    render(<SettingsDialog settings={{ ...settings, terminalGpuRendering: false }} shortcuts={[]} onSettingsChange={vi.fn()} onClose={vi.fn()} initialSection="terminal" />);
    expect(screen.getByRole("checkbox", { name: "GPU rendering" })).not.toBeChecked();
  });
});
