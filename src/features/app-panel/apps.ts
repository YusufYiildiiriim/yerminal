/**
 * An app of the right dock as the backend reports it. The page never sees a path or a url; a saved
 * app also reports its launch arguments (text this page typed) and its executable's file name.
 */
export interface AppInfo {
  id: string;
  name: string;
  kind: "builtin" | "custom" | "web";
  args?: string;
  exe_name?: string;
}

/** Shown until (or when) the backend list is not there; the real catalog and its urls live in the backend. */
export const READY_MADE_APPS: readonly AppInfo[] = [
  { id: "youtube-music", name: "YouTube Music", kind: "builtin" },
  { id: "youtube", name: "YouTube", kind: "builtin" },
  { id: "x", name: "X", kind: "builtin" },
];

export function splitApps(list: readonly AppInfo[]): { ready: AppInfo[]; own: AppInfo[] } {
  return { ready: list.filter((app) => app.kind === "builtin"), own: list.filter((app) => app.kind === "custom" || app.kind === "web") };
}

/** Display name of an id: current list first, then a name seen earlier (an app removed from the list while open), then the id. */
export function nameOf(id: string, list: readonly AppInfo[], seen: ReadonlyMap<string, string>): string {
  return list.find((app) => app.id === id)?.name ?? seen.get(id) ?? id;
}

/** Two-letter badge of an app name: the first letters of two words ("VS Code" is VC), or the first two letters of one ("Postman" is Po). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  const word = words[0];
  return word.length === 1 ? word.toUpperCase() : word[0].toUpperCase() + word[1].toLowerCase();
}

/** A stable hue (0-359) for an app id, so each badge keeps its own tint. */
export function hueOf(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}
