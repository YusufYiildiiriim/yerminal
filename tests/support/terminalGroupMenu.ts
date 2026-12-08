import { fireEvent, screen, within } from "@testing-library/react";

// The terminals sidebar shows each group as a row with its own "..." menu
// (Add terminal, Rename group, Close group, Close group and terminals, New group).

export function activeGroup(): HTMLElement {
  const group = document.querySelector<HTMLElement>(".ts-group[data-active]");
  if (!group) throw new Error("No active terminal group in the sidebar");
  return group;
}

export function activeGroupSelector(): HTMLElement {
  return within(activeGroup()).getByRole("button", { name: /^Switch to group / });
}

export function openActiveGroupMenu() {
  fireEvent.click(within(activeGroup()).getByRole("button", { name: / group actions$/ }));
}

export function activeGroupAction(item: string) {
  openActiveGroupMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

export function addTerminalFromSidebar() {
  activeGroupAction("Add terminal");
}

export function switchToGroup(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Switch to group ${name}` }));
}
