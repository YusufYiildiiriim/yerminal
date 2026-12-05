import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloseAppsDialog } from "../../src/features/app-panel/CloseAppsDialog";

afterEach(cleanup);

describe("CloseAppsDialog", () => {
  it("offers Close apps, Keep apps open and Cancel", () => {
    render(<CloseAppsDialog text="1 hosted app is open." onChoose={vi.fn()} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close apps" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep apps open" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("shows the given text", () => {
    render(<CloseAppsDialog text="Stop 2 running terminal sessions. 1 hosted app is open." onChoose={vi.fn()} />);
    expect(screen.getByText("Stop 2 running terminal sessions. 1 hosted app is open.")).toBeTruthy();
  });

  it("Close apps reports close-apps", () => {
    const onChoose = vi.fn();
    render(<CloseAppsDialog text="x" onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close apps" }));
    expect(onChoose).toHaveBeenCalledWith("close-apps");
  });

  it("Keep apps open reports keep-apps", () => {
    const onChoose = vi.fn();
    render(<CloseAppsDialog text="x" onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: "Keep apps open" }));
    expect(onChoose).toHaveBeenCalledWith("keep-apps");
  });

  it("Cancel reports cancel", () => {
    const onChoose = vi.fn();
    render(<CloseAppsDialog text="x" onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChoose).toHaveBeenCalledWith("cancel");
  });

  it("Escape cancels", () => {
    const onChoose = vi.fn();
    render(<CloseAppsDialog text="x" onChoose={onChoose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onChoose).toHaveBeenCalledWith("cancel");
  });
});
