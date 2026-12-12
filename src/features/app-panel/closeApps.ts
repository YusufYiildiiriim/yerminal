import { isWindowsPlatform } from "./platform";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { nameOf, type AppInfo } from "./apps";

/** What the user picks when yerminal is closed while hosted apps are open. */
export type CloseChoice = "close-apps" | "keep-apps" | "cancel";

export interface CloseFacts {
  /** Names of files with unsaved editor changes. */
  unsavedNames: string[];
  runningTerminals: number;
  hostedApps: number;
}

/**
 * What the close request needs: nothing, the existing plain prompt (terminals or unsaved files
 * only), or the apps choice (at least one hosted app; terminals and unsaved files are then named
 * in the same dialog).
 */
export type ClosePlan =
  | { kind: "none" }
  | { kind: "plain"; text: string }
  | { kind: "apps"; text: string };

export function planWindowClose(facts: CloseFacts): ClosePlan {
  const unsavedMessage = facts.unsavedNames.length > 0 ? `Discard unsaved changes to ${facts.unsavedNames.join(", ")}` : "";
  const terminalMessage = facts.runningTerminals > 0
    ? `stop ${facts.runningTerminals} running terminal session${facts.runningTerminals === 1 ? "" : "s"}`
    : "";
  if (facts.hostedApps === 0) {
    if (!unsavedMessage && !terminalMessage) return { kind: "none" };
    const text = unsavedMessage && terminalMessage
      ? `${unsavedMessage} and ${terminalMessage} before closing Yerminal?`
      : unsavedMessage
        ? `${unsavedMessage} and close Yerminal?`
        : `${terminalMessage[0].toLocaleUpperCase()}${terminalMessage.slice(1)} and close Yerminal?`;
    return { kind: "plain", text };
  }
  const apps = `${facts.hostedApps} hosted app${facts.hostedApps === 1 ? " is" : "s are"} open.`;
  const parts = [unsavedMessage, terminalMessage].filter(Boolean);
  if (parts.length === 0) return { kind: "apps", text: apps };
  const first = parts.join(" and ");
  return { kind: "apps", text: `${first[0].toLocaleUpperCase()}${first.slice(1)}. ${apps}` };
}

/** Names of the hosted apps open right now; [] outside Tauri or when the backend does not answer. */
export async function hostedAppNames(): Promise<string[]> {
  if (!isTauri() || !isWindowsPlatform()) return [];
  try {
    const state = await invoke<{ apps?: unknown }>("app_panel_state");
    const ids = Array.isArray(state?.apps) ? state.apps.filter((app): app is string => typeof app === "string") : [];
    if (ids.length === 0) return [];
    // Saved app names; an id without a saved name is shown as it is.
    const list = await invoke<AppInfo[]>("app_panel_apps_list").catch(() => [] as AppInfo[]);
    return ids.map((id) => nameOf(id, Array.isArray(list) ? list : [], new Map()));
  } catch {
    return [];
  }
}

/** Hosted apps open right now; 0 outside Tauri or when the backend does not answer. */
export async function hostedAppCount(): Promise<number> {
  if (!isTauri() || !isWindowsPlatform()) return 0;
  try {
    const state = await invoke<{ apps?: unknown }>("app_panel_state");
    return Array.isArray(state?.apps) ? state.apps.length : 0;
  } catch {
    return 0;
  }
}

/** Which steps a choice means: close the hosted windows first (if asked), then let yerminal exit. */
export function choiceOutcome(choice: CloseChoice): { closeHosted: boolean; quit: boolean } {
  if (choice === "close-apps") return { closeHosted: true, quit: true };
  if (choice === "keep-apps") return { closeHosted: false, quit: true };
  return { closeHosted: false, quit: false };
}
