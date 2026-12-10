import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle, type HTMLAttributes, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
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

const panelProps = vi.hoisted(() => ({ current: null as null | { onCollapse?: () => void; onExpand?: () => void } }));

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
    // Other Panels render too (the app dock); keep only the sidebar Panel.
    if (props.className === "tools-panel") panelProps.current = props as unknown as typeof panelProps.current;
    useImperativeHandle(ref, () => ({ collapse() {}, expand() {}, resize() {}, getSize: () => 25, isCollapsed: () => false, isExpanded: () => true }));
    const { children, ...rest } = props;
    return <div {...rest}>{children}</div>;
  });
  return { ...actual, Panel: FakePanel };
});

beforeEach(() => {
  localStorage.setItem("yerminal.terminal-workspaces", JSON.stringify({ workspaces: [{ id: "workspace-1", name: "Workspace 1", rootPath: "C:/repo", folderPaths: ["C:/repo"] }], activeId: "workspace-1" }));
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
    await user.click(screen.getByRole("button", { name: "Settings" }));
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
    await user.click(screen.getByRole("button", { name: /^Workspace / }));
    const [menuItem] = await screen.findAllByRole("menuitem");
    press(menuItem);
    expect(isCollapsed()).toBe(false);
  });

  it("stays open for presses on the backdrop of a modal opened from the sidebar", async () => {
    const user = userEvent.setup();
    await openAutoHidePanel(user);
    await user.click(screen.getByRole("button", { name: "Settings" }));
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

// Issue #108: the collapsed sidebar keeps its content in the layout (only clipped), so its controls stayed in the Tab order.
describe("collapsed sidebar focus order (issue #108)", () => {
  function sidebarContent(): HTMLElement {
    const content = document.querySelector<HTMLElement>(".workspace-sidebar-content");
    if (!content) throw new Error("sidebar content not rendered");
    return content;
  }

  it("makes the sidebar content inert while auto-hide collapses it, and restores it when expanded", async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(sidebarContent().hasAttribute("inert")).toBe(false);

    await user.click(screen.getByRole("button", { name: /automatically hide workspace panel/i }));
    expect(isCollapsed()).toBe(true);
    expect(sidebarContent().hasAttribute("inert")).toBe(true);
    expect(sidebarContent().querySelector(".ts-group-more")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: /disable automatic hiding/i }));
    expect(isCollapsed()).toBe(false);
    expect(sidebarContent().hasAttribute("inert")).toBe(false);
  });

  it("makes the content inert when the rail is double-clicked to collapse it, and keeps the rail reachable", () => {
    render(<App />);
    fireEvent.click(railItem(), { detail: 1 });
    fireEvent.click(railItem(), { detail: 2 });
    expect(isCollapsed()).toBe(true);
    expect(sidebarContent().hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".tool-sidebar")?.closest("[inert]")).toBeNull();
    expect(railItem().closest("[inert]")).toBeNull();
  });
});

describe("collapsed sidebar follows the Panel's own collapse and expand (issue #108)", () => {
  function sidebarContent(): HTMLElement {
    const content = document.querySelector<HTMLElement>(".workspace-sidebar-content");
    if (!content) throw new Error("sidebar content not rendered");
    return content;
  }

  it("a handle drag that collapses the Panel makes the content inert, and a drag that expands it restores it", () => {
    render(<App />);
    expect(sidebarContent().hasAttribute("inert")).toBe(false);

    act(() => panelProps.current?.onCollapse?.());
    expect(toolsPanel().dataset.autohideCollapsed).toBe("true");
    expect(sidebarContent().hasAttribute("inert")).toBe(true);

    act(() => panelProps.current?.onExpand?.());
    expect(toolsPanel().dataset.autohideCollapsed).toBe("false");
    expect(sidebarContent().hasAttribute("inert")).toBe(false);
  });

  it("a drag expand after auto-hide collapsed the panel leaves the visible sidebar focusable", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /automatically hide workspace panel/i }));
    expect(isCollapsed()).toBe(true);

    act(() => panelProps.current?.onExpand?.());
    expect(isCollapsed()).toBe(false);
    expect(sidebarContent().hasAttribute("inert")).toBe(false);
  });
});
