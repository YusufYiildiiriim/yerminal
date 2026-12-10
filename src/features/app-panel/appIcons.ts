/**
 * Marks for the apps. The app panel header and the open app rows show the picked mark; without a
 * choice they show the app's own icon (read from its window), and the initials when there is none.
 * "Initials" is a choice of its own; clearing the choice goes back to the app's icon. The right rail
 * squares always show the initials. The choice is kept per app id in local storage.
 */
export interface AppIcon {
  id: string;
  label: string;
  /** SVG path data on a 24x24 stroke grid. */
  paths: readonly string[];
}

export const APP_ICONS: readonly AppIcon[] = [
  { id: "play", label: "Video", paths: ["M4 5h16v14H4z", "M10 9l5 3-5 3z"] },
  { id: "music", label: "Music", paths: ["M9 18V5l11-2v13", "M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3z", "M20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z"] },
  { id: "chat", label: "Chat", paths: ["M4 5h16v11H9l-5 4z"] },
  { id: "mail", label: "Mail", paths: ["M3 6h18v12H3z", "M3 7l9 6 9-6"] },
  { id: "globe", label: "Web", paths: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M3 12h18", "M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9s1-6.3 3.5-9z"] },
  { id: "code", label: "Code", paths: ["M8 8l-4 4 4 4", "M16 8l4 4-4 4", "M13.5 5l-3 14"] },
  { id: "terminal", label: "Terminal", paths: ["M3 5h18v14H3z", "M7 10l3 2-3 2", "M12 15h5"] },
  { id: "note", label: "Notes", paths: ["M6 3h9l4 4v14H6z", "M14 3v5h5", "M9 13h7", "M9 17h5"] },
  { id: "chart", label: "Chart", paths: ["M4 20V4", "M4 20h16", "M8 16v-4", "M12 16V8", "M16 16v-6"] },
  { id: "star", label: "Star", paths: ["M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"] },
];

const STORAGE_KEY = "yerminal.app-icons";

export function appIconById(id: string | null | undefined): AppIcon | undefined {
  return id ? APP_ICONS.find((icon) => icon.id === id) : undefined;
}

/** Rail label of an app name: the first letter of one word ("YouTube" is Y), or of each word ("YouTube Music" is YM, up to three). */
export function railInitialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words.slice(0, 3).map((word) => [...word][0]).join("").toLocaleUpperCase();
}

/** The stored choice that keeps the initials even when the app has an icon of its own. */
export const INITIALS_CHOICE = "initials";

/** What an app's mark shows: a picked mark, the app's own icon (a data URL) or its initials. */
export type AppMark = { kind: "icon"; icon: AppIcon } | { kind: "image"; src: string } | { kind: "initials" };

/**
 * The mark of one app: a picked mark wins, "Initials" keeps the initials, and without a choice the
 * app's own icon is shown when it could be read (the initials otherwise).
 */
export function resolveAppMark(choice: string | null | undefined, realIcon: string | null | undefined): AppMark {
  const icon = appIconById(choice);
  if (icon) return { kind: "icon", icon };
  if (choice !== INITIALS_CHOICE && realIcon) return { kind: "image", src: realIcon };
  return { kind: "initials" };
}

const isChoice = (id: unknown): id is string => typeof id === "string" && (id === INITIALS_CHOICE || appIconById(id) !== undefined);

/** Only the known choices of a stored map (a mark id or "initials"); ids of icons that no longer exist are dropped. */
export function validAppIcons(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, icon]) => isChoice(icon)));
}

/** The stored choices (a mark id or "initials"); ids of icons that no longer exist are dropped. */
export function readAppIcons(storage: Pick<Storage, "getItem"> = localStorage): Record<string, string> {
  try {
    return validAppIcons(JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

/** A copy of `icons` with the mark of one app set (a mark id or "initials"; null clears it). */
export function withAppIcon(icons: Record<string, string>, appId: string, iconId: string | null): Record<string, string> {
  const next = { ...icons };
  if (isChoice(iconId)) next[appId] = iconId;
  else delete next[appId];
  return next;
}

/** Replaces every stored choice at once (turning apps per workspace off hands one workspace's marks back). */
export function writeAppIcons(icons: Record<string, string>, storage: Pick<Storage, "setItem"> = localStorage): Record<string, string> {
  const next = validAppIcons(icons);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A preference only; without persistence the app shows its own icon or its initials.
  }
  return next;
}

/** Sets the mark of one app (a mark id or "initials"; null clears it, back to the app's own icon) and returns the new map. */
export function writeAppIcon(appId: string, iconId: string | null, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Record<string, string> {
  return writeAppIcons(withAppIcon(readAppIcons(storage), appId, iconId), storage);
}
