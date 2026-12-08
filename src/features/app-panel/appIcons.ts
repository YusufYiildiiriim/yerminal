/**
 * Marks for the apps. The app panel header shows the picked icon above the app (the initials when
 * none is picked); the right rail squares always show the initials, so the mark is not drawn twice.
 * The choice is kept per app id in local storage.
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

/** The stored choices; ids of icons that no longer exist are dropped. */
export function readAppIcons(storage: Pick<Storage, "getItem"> = localStorage): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, icon]) => typeof icon === "string" && appIconById(icon)));
  } catch {
    return {};
  }
}

/** Sets (or with null clears) the icon of one app and returns the new map. */
export function writeAppIcon(appId: string, iconId: string | null, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Record<string, string> {
  const next = { ...readAppIcons(storage) };
  if (iconId && appIconById(iconId)) next[appId] = iconId;
  else delete next[appId];
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A preference only; the rail falls back to initials without persistence.
  }
  return next;
}
