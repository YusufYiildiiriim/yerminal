import { render } from "@testing-library/react";
import { useState } from "react";
import { vi, type Mock } from "vitest";
import { AppPanelDock } from "../../src/features/app-panel/AppPanelDock";

export const RECT = { x: 1000, y: 112, width: 380, height: 700 };
export const empty = { apps: [], active: null };

/** Every element sits on the dock rect unless it carries its own box in data-box ("x,y,w,h"). */
export function mockLayout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const own = this.getAttribute("data-box")?.split(",").map(Number);
    const [x, y, width, height] = own ?? [RECT.x, RECT.y, RECT.width, RECT.height];
    return { left: x, top: y, width, height, right: x + width, bottom: y + height, x, y, toJSON: () => ({}) } as DOMRect;
  });
}

/** Shared per-test reset: clean storage and DOM, default backend answers, fixed layout. */
export function resetDock(invoke: Mock) {
  localStorage.clear();
  document.body.innerHTML = "";
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => (command === "app_panel_state" ? empty : undefined));
  mockLayout();
}

/** A native still frame: size, offset inside the dock box (device pixels), then BGRA rows. */
export function frame(width: number, height: number, x = 0, y = 0): ArrayBuffer {
  const bytes = new Uint8Array(16 + width * height * 4).fill(120);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  view.setInt32(8, x, true);
  view.setInt32(12, y, true);
  return bytes.buffer;
}

export function dialogAt(box: string) {
  const dialog = document.createElement("section");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("data-box", box);
  return dialog;
}

export const settle = () => new Promise((r) => setTimeout(r, 120));

export function setup(props: Partial<{ open: boolean; browse: boolean; onClose: () => void; onAppIconChange: (id: string, iconId: string | null) => void }> = {}) {
  const onClose = props.onClose ?? vi.fn();
  /** The selection state is kept here, the way App keeps it: a launch closes the selection. */
  function Dock() {
    const [browse, setBrowse] = useState(props.browse ?? false);
    return <AppPanelDock open={props.open ?? true} browse={browse} onBrowseChange={setBrowse} onClose={onClose} onAppIconChange={props.onAppIconChange} />;
  }
  render(<Dock />);
  return { onClose };
}
