import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WelcomeScreen } from "../../src/features/workspace/WelcomeScreen";

describe("WelcomeScreen", () => {
  it("offers Open folder, and Open workspace", async () => {
    const user = userEvent.setup();
    const handlers = { onOpenFolder: vi.fn(), onOpenWorkspace: vi.fn(), onNewTerminal: vi.fn() };
    render(<WelcomeScreen {...handlers} />);
    expect(screen.getByRole("heading", { name: "Start with a folder" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open folder/i }));
    await user.click(screen.getByRole("button", { name: "Open workspace" }));
    await user.click(screen.getByRole("button", { name: "New Terminal" }));
    expect(handlers.onOpenFolder).toHaveBeenCalledTimes(1);
    expect(handlers.onOpenWorkspace).toHaveBeenCalledTimes(1);
    expect(handlers.onNewTerminal).toHaveBeenCalledTimes(1);
  });
});
