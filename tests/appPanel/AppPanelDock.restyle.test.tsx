import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";
import { settle } from "./AppPanelDock.helpers";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

const invokeMock = vi.mocked(invoke);

describe("Apps panel add menu sections", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "app_panel_state") return { apps: [], active: null };
      if (command === "app_panel_apps_list") {
        return [
          { id: "youtube", name: "YouTube", kind: "builtin" },
          { id: "own-1", name: "Figma", kind: "custom", exe_name: "figma.exe" },
        ];
      }
      return undefined;
    });
  });

  afterEach(() => cleanup());

  it("labels the ready-made apps and the user's apps, in that order, in the Add menu", async () => {
    render(<AppPanelDock open onClose={vi.fn()} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add app" }));
    const labels = Array.from(document.querySelectorAll(".app-panel-menu-label")).map((element) => element.textContent);
    expect(labels).toEqual(["Ready-made", "Your apps"]);
  });
});
