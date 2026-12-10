import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opener = vi.hoisted(() => ({ openUrl: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opener.openUrl, revealItemInDir: vi.fn() }));

import { SettingsDialog, type AppSettings } from "../../src/features/settings/SettingsDialog";
import { CURRENT_VERSION, RELEASES, whatsNewRelease } from "../../src/features/releaseNotes/releaseNotes";

const settings: AppSettings = {
  theme: "ember",
  editorFontFamily: "Consolas, monospace",
  editorFontSize: 14,
  terminalFontFamily: "Consolas, monospace",
  terminalFontSize: 13,
  quickOpenScope: "active",
  rootFolderExpansion: "independent",
  autoSave: true,
  agentUsageEnabled: false,
};

const renderDialog = () => render(<SettingsDialog settings={settings} shortcuts={[]} onSettingsChange={vi.fn()} onClose={vi.fn()} />);

beforeEach(() => {
  opener.openUrl.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("About section", () => {
  it("shows the app name, version, channel and license", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "About" }));
    const about = screen.getByRole("region", { name: "About" });
    expect(within(about).getByRole("heading", { name: "Yerminal" })).toBeInTheDocument();
    expect(within(about).getByText(new RegExp(`v${CURRENT_VERSION.replace(/\./g, "\\.")} · Stable`))).toBeInTheDocument();
    expect(within(about).getByText("MIT")).toBeInTheDocument();
  });

  it("opens the repository and the new issue page in the browser", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "About" }));
    const about = screen.getByRole("region", { name: "About" });
    await user.click(within(about).getByRole("button", { name: "GitHub" }));
    expect(opener.openUrl).toHaveBeenLastCalledWith(RELEASES.repository);
    await user.click(within(about).getByRole("button", { name: "Report an issue" }));
    expect(opener.openUrl).toHaveBeenLastCalledWith(`${RELEASES.repository}/issues/new`);
  });

  it("copies version, platform and webview to the clipboard", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "About" }));
    await user.click(within(screen.getByRole("region", { name: "About" })).getByRole("button", { name: "Copy diagnostics" }));
    const text = await navigator.clipboard.readText();
    expect(text.split("\n")[0]).toBe(`Yerminal v${CURRENT_VERSION} (Stable)`);
    expect(text).toContain("Platform: ");
    expect(text).toContain("Webview: ");
    expect(await within(screen.getByRole("region", { name: "About" })).findByRole("status")).toHaveTextContent("Diagnostics copied");
  });

  it("says so when the clipboard refuses the diagnostics", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "About" }));
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    await user.click(within(screen.getByRole("region", { name: "About" })).getByRole("button", { name: "Copy diagnostics" }));
    expect(await within(screen.getByRole("region", { name: "About" })).findByRole("status")).toHaveTextContent("Could not copy diagnostics");
  });
});

describe("Release section", () => {
  it("shows the installed version and states that updates are not checked", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    const release = screen.getByRole("region", { name: "Release" });
    expect(within(release).getByText(`v${CURRENT_VERSION}`)).toBeInTheDocument();
    expect(within(release).getByRole("status")).toHaveTextContent("does not check for updates");
    expect(within(release).queryByRole("button", { name: /update|install/i })).not.toBeInTheDocument();
    expect(within(release).queryByRole("switch")).not.toBeInTheDocument();
  });

  it("links to the GitHub releases page", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    await user.click(within(screen.getByRole("region", { name: "Release" })).getByRole("button", { name: "Check releases on GitHub" }));
    expect(opener.openUrl).toHaveBeenLastCalledWith(`${RELEASES.repository}/releases`);
  });

  it("lists the closed issues of the running version under What's new", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    const latest = whatsNewRelease(RELEASES.releases, CURRENT_VERSION);
    const list = within(screen.getByRole("region", { name: "Release" })).getByRole("list", { name: `What's new in v${latest?.version}` });
    expect(within(list).getAllByRole("listitem")).toHaveLength(latest?.issues.length ?? -1);
    expect(within(list).getByText(latest?.issues[0]?.title ?? "")).toBeInTheDocument();
  });

  it("opens the release notes view from All release notes and returns to settings on Escape", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    await user.click(screen.getByRole("button", { name: "All release notes" }));
    expect(screen.getByRole("dialog", { name: "Version notes" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Version notes" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
  });
});

describe("returning from All release notes", () => {
  it("returns focus to the All release notes button when the notes view closes with Escape", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    await user.click(screen.getByRole("button", { name: "All release notes" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "All release notes" })).toHaveFocus();
  });

  it("returns focus to the All release notes button when the notes view closes with its close button", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Release" }));
    await user.click(screen.getByRole("button", { name: "All release notes" }));
    await user.click(screen.getByRole("button", { name: "Close version notes" }));
    expect(screen.getByRole("button", { name: "All release notes" })).toHaveFocus();
  });
});
