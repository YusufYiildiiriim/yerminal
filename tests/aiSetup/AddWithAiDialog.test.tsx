import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddWithAiDialog } from "../../src/features/app-panel/AddWithAiDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve({ listening: true, endpoint: "pipe" })) }));

const writeText = vi.fn((_text: string) => Promise.resolve());

describe("Add with AI: design MCP setup (#180)", () => {
  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });
  afterEach(cleanup);

  it("shows the design MCP install command per agent and a prompt that opens design mode, both copyable", async () => {
    render(<AddWithAiDialog onClose={() => undefined} />);
    expect(screen.getByText("claude mcp add -s user yerminal-apps -- npx -y @yerminal/apps-mcp")).toBeInTheDocument();
    expect(screen.getByText("claude mcp add -s user yerminal-design -- npx -y @yerminal/design-mcp")).toBeInTheDocument();
    const prompt = screen.getByText(/^Use yerminal-design-mcp: open/);

    fireEvent.click(screen.getByRole("button", { name: "Copy design MCP install command" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("claude mcp add -s user yerminal-design -- npx -y @yerminal/design-mcp"));
    fireEvent.click(screen.getByRole("button", { name: "Copy design prompt" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(prompt.textContent));

    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    expect(screen.getByText("codex mcp add yerminal-design -- npx -y @yerminal/design-mcp")).toBeInTheDocument();
  });
});
