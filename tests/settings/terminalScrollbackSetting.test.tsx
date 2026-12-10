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

describe("Terminal scrollback setting", () => {
  afterEach(cleanup);

  it("shows 10,000 lines by default and reports a changed value as a number", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={onSettingsChange} onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Terminal", exact: true }));

    const select = screen.getByRole("combobox", { name: "Scrollback" });
    expect(select).toHaveValue("10000");
    expect(screen.getByText("Lines each terminal keeps for scrolling back. Lower uses less memory.")).toBeInTheDocument();

    await user.selectOptions(select, "1000");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...settings, terminalScrollback: 1000 });
  });

  it("reflects a stored value", () => {
    render(<SettingsDialog settings={{ ...settings, terminalScrollback: 50000 }} shortcuts={[]} onSettingsChange={vi.fn()} onClose={vi.fn()} initialSection="terminal" />);
    expect(screen.getByRole("combobox", { name: "Scrollback" })).toHaveValue("50000");
  });
});
