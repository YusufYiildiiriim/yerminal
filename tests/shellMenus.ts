import type { UserEvent } from "@testing-library/user-event";
import { screen } from "@testing-library/react";

type Scope = { getByRole: typeof screen.getByRole };

// Opens the workspace folder menu (the folder button in the terminals sidebar) and picks one of its items.
export async function chooseWorkspaceAction(user: UserEvent, scope: Scope, item: string) {
  await user.click(scope.getByRole("button", { name: /^Workspace / }));
  const label = item === "Delete workspace" ? "Close workspace" : item;
  await user.click(await screen.findByRole("menuitem", { name: label }));
}

// Opens the workspace folder menu and picks a workspace by its name.
export async function chooseWorkspace(user: UserEvent, name: string) {
  await user.click(screen.getByRole("button", { name: /^Workspace / }));
  await user.click(await screen.findByRole("menuitem", { name: new RegExp("^" + name) }));
}
