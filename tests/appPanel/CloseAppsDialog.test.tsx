import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloseAppsDialog } from "../../src/features/app-panel/CloseAppsDialog";

afterEach(cleanup);

const terminals = [
  { id: "t1", name: "claude", folder: "C:/dev/yerminal" },
  { id: "t2", name: "npm run tauri dev", folder: "C:/dev/yerminal" },
];

function renderDialog(overrides: Partial<Parameters<typeof CloseAppsDialog>[0]> = {}) {
  const onChoose = vi.fn();
  render(<CloseAppsDialog terminals={terminals} apps={[]} unsaved={[]} onChoose={onChoose} {...overrides} />);
  return onChoose;
}

// The close dialog names what is still open (reference close-warnings.html).
describe("CloseAppsDialog", () => {
  it("is titled Close Yerminal? and says what closing does", () => {
    renderDialog();
    expect(screen.getByRole("dialog", { name: "Close Yerminal?" })).toBeTruthy();
    expect(screen.getByText("Closing stops running processes and discards unsaved edits.")).toBeTruthy();
  });

  it("lists the running terminals with their folders and a count", () => {
    renderDialog();
    expect(screen.getByText("Running terminals (2)")).toBeTruthy();
    expect(screen.getByText("claude")).toBeTruthy();
    expect(screen.getByText("npm run tauri dev")).toBeTruthy();
    expect(screen.getAllByText("C:/dev/yerminal")).toHaveLength(2);
    expect(screen.getByText("Child processes will be stopped.")).toBeTruthy();
  });

  it("lists hosted apps and unsaved files only when there are some", () => {
    renderDialog({ terminals: [], apps: ["notes-web"], unsaved: [{ id: "tab-1", name: "notes.txt" }] });
    expect(screen.queryByText(/Running terminals/)).toBeNull();
    expect(screen.getByText("Hosted apps (1)")).toBeTruthy();
    expect(screen.getByText("notes-web")).toBeTruthy();
    expect(screen.getByText("Unsaved files (1)")).toBeTruthy();
    expect(screen.getByText("notes.txt")).toBeTruthy();
  });

  it("offers Cancel and Close anyway, and Keep apps open only when apps are hosted", () => {
    renderDialog({ terminals: [], apps: [], unsaved: [{ id: "tab-1", name: "notes.txt" }] });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close anyway" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep apps open" })).toBeNull();
  });

  it("with hosted apps it also offers Keep apps open", () => {
    renderDialog({ apps: ["notes-web"] });
    expect(screen.getByRole("button", { name: "Keep apps open" })).toBeTruthy();
  });

  it("Close anyway reports close-apps", () => {
    const onChoose = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Close anyway" }));
    expect(onChoose).toHaveBeenCalledWith("close-apps");
  });

  it("Keep apps open reports keep-apps", () => {
    const onChoose = renderDialog({ apps: ["notes-web"] });
    fireEvent.click(screen.getByRole("button", { name: "Keep apps open" }));
    expect(onChoose).toHaveBeenCalledWith("keep-apps");
  });

  it("Cancel reports cancel", () => {
    const onChoose = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChoose).toHaveBeenCalledWith("cancel");
  });

  it("Escape cancels", () => {
    const onChoose = renderDialog();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onChoose).toHaveBeenCalledWith("cancel");
  });

  it("the footer keeps Cancel first and Close anyway last", () => {
    renderDialog();
    const buttons = within(screen.getByRole("dialog")).getAllByRole("button").map((button) => button.textContent);
    expect(buttons[buttons.length - 2]).toBe("Cancel");
    expect(buttons[buttons.length - 1]).toBe("Close anyway");
  });

  it("shows each unsaved file with its folder path inside the workspace", () => {
    renderDialog({ terminals: [], unsaved: [{ id: "tab-1", name: "AppShell.tsx", folder: "src/app" }] });
    const row = screen.getByText("AppShell.tsx").closest(".close-apps-row") as HTMLElement;
    expect(within(row).getByText("src/app")).toBeTruthy();
  });

  it("each unsaved file has a Save button that reports its id", () => {
    const onSave = vi.fn();
    renderDialog({ terminals: [], unsaved: [{ id: "tab-1", name: "notes.txt" }], onSave });
    const row = screen.getByText("notes.txt").closest(".close-apps-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("tab-1");
  });

  it("Save all and close appears with unsaved files and reports save-all", () => {
    const onSaveAll = vi.fn();
    renderDialog({ terminals: [], unsaved: [{ id: "tab-1", name: "notes.txt" }], onSaveAll });
    fireEvent.click(screen.getByRole("button", { name: "Save all and close" }));
    expect(onSaveAll).toHaveBeenCalledTimes(1);
  });

  it("shows how long each terminal has been open", () => {
    renderDialog({ terminals: [{ id: "t1", name: "claude", folder: null, openedAt: Date.now() - 41 * 60_000 }] });
    expect(screen.getByText("41 min")).toBeTruthy();
  });

  it("shows no elapsed time for a terminal without an opening time", () => {
    renderDialog();
    expect(screen.queryByText(/ min$/)).toBeNull();
  });
});
