import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle, type HTMLAttributes, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => false,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

vi.mock("../../src/features/terminal/TerminalPane", () => ({
  default: () => <div data-testid="mock-terminal">Terminal Pane</div>,
}));

// jsdom has no layout, so react-resizable-panels cannot size the tools panel and its
// imperative collapse()/expand() throw. This test checks App's auto-hide state (the
// data-autohide-collapsed attribute that drives the CSS), so Panel is replaced by a div
// that keeps the same props and exposes no-op collapse/expand.
vi.mock("react-resizable-panels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-resizable-panels")>();
  const FakePanel = forwardRef<unknown, HTMLAttributes<HTMLDivElement> & { children?: ReactNode }>(function FakePanel(props, ref) {
    useImperativeHandle(ref, () => ({ collapse() {}, expand() {}, resize() {}, getSize: () => 25, isCollapsed: () => false, isExpanded: () => true }));
    const { children, ...rest } = props;
    return <div {...rest}>{children}</div>;
  });
  return { ...actual, Panel: FakePanel };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.querySelectorAll("[data-test-outside]").forEach((node) => node.remove());
});

function toolsPanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>(".tools-panel");
  if (!panel) throw new Error("tools panel not rendered");
  return panel;
}

function isCollapsed(): boolean {
  return toolsPanel().dataset.autohideCollapsed === "true";
}

function panelContent(): HTMLElement {
  const content = toolsPanel().querySelector<HTMLElement>(".tool-content");
  if (!content) throw new Error("panel content not rendered");
  return content;
}

// Stands in for the editor and terminal area: a non-focusable region outside the sidebar.
function outsideArea(): HTMLElement {
  const area = document.createElement("div");
  area.setAttribute("data-test-outside", "");
  area.textContent = "Editor and terminal area";
  document.body.appendChild(area);
  return area;
}

// Mimics a mouse press: the pointer events fire and the focused control, if any, loses focus to the body
// when the press lands outside it (the browser moves focus to nothing). No click is dispatched, so app
// click handlers on panel content do not run and the test only exercises the sidebar's auto-hide rules.
function press(target: HTMLElement) {
  fireEvent.pointerDown(target);
  fireEvent.mouseDown(target);
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && !target.contains(active)) act(() => active.blur());
  fireEvent.pointerUp(target);
  fireEvent.mouseUp(target);
}

function railItem(): HTMLButtonElement {
  const item = document.querySelector<HTMLButtonElement>(".tool-sidebar-item");
  if (!item) throw new Error("rail item not rendered");
  return item;
}

// Enables auto-hide, then opens the panel the way a user does: by clicking a rail item.
async function openAutoHidePanel(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(screen.getByRole("button", { name: /automatically hide workspace panel/i }));
  expect(isCollapsed()).toBe(true);
  await user.click(railItem());
  // A real click focuses the rail button; jsdom's click does not always do so, so focus it explicitly.
  act(() => railItem().focus());
  expect(isCollapsed()).toBe(false);
  // With no terminal yet, opening the Terminal view asks for one; dismiss that prompt so these tests see no modal.
  const prompt = document.querySelector<HTMLElement>(".terminal-open-backdrop");
  if (prompt) fireEvent.mouseDown(prompt);
  expect(document.querySelector('[aria-modal="true"]')).toBeNull();
}

describe("workspace panel auto-hide", () => {
  it("stays open when a non-focusable area inside the panel is clicked", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    press(panelContent());
    expect(isCollapsed()).toBe(false);
  });

  it("stays open when focus moves to a control elsewhere inside the rail", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    await user.click(screen.getByRole("button", { name: /help & settings/i }));
    await user.keyboard("{Escape}");
    expect(isCollapsed()).toBe(false);
  });

  it("collapses when a click lands on the terminal area outside the panel", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    press(outsideArea());
    expect(isCollapsed()).toBe(true);
  });

  it("collapses when a non-focusable area outside the panel is clicked after a click inside it", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    press(panelContent());
    expect(isCollapsed()).toBe(false);
    press(outsideArea());
    expect(isCollapsed()).toBe(true);
  });

  it("collapses when keyboard focus moves from the panel to an element outside it", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    const outside = document.createElement("input");
    outside.setAttribute("data-test-outside", "");
    document.body.appendChild(outside);
    act(() => railItem().focus());
    act(() => outside.focus());
    expect(isCollapsed()).toBe(true);
  });

  it("stays open for presses on a menu opened from the panel", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    await user.click(screen.getByRole("button", { name: "Workspace actions" }));
    const [menuItem] = screen.getAllByRole("menuitem");
    press(menuItem);
    expect(isCollapsed()).toBe(false);
  });

  it("stays open for presses on the backdrop of a modal opened from the sidebar", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    await user.click(screen.getByRole("button", { name: /help & settings/i }));
    const backdrop = document.querySelector<HTMLElement>(".settings-overlay");
    if (!backdrop) throw new Error("settings dialog not rendered");
    press(backdrop);
    expect(isCollapsed()).toBe(false);
  });

  it("collapses when the window loses focus after a press inside the panel", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    press(panelContent());
    expect(isCollapsed()).toBe(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(isCollapsed()).toBe(true);
  });

  it("keeps the panel open after a press inside when focus moves outside without a click (typing and selection)", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    const outside = document.createElement("input");
    outside.setAttribute("data-test-outside", "");
    document.body.appendChild(outside);
    act(() => railItem().focus());
    press(railItem());
    act(() => outside.focus());
    expect(isCollapsed()).toBe(false);
    press(outsideArea());
    expect(isCollapsed()).toBe(true);
  });

  it("keydown only clears the inside-press flag, so a later keyboard focus move outside collapses", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    const outside = document.createElement("input");
    outside.setAttribute("data-test-outside", "");
    document.body.appendChild(outside);
    act(() => railItem().focus());
    press(railItem());
    fireEvent.keyDown(document.body, { key: "a" });
    expect(isCollapsed()).toBe(false);
    act(() => outside.focus());
    expect(isCollapsed()).toBe(true);
  });
});
