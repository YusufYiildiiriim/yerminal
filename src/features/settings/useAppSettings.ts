import { useEffect, useState } from "react";
import { applyInterfaceSize } from "./interfaceSize";
import { readAppSettings, SETTINGS_KEY } from "./appSettings";
import type { AppSettings } from "./SettingsDialog";

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(readAppSettings);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.style.setProperty("--editor-font-family", settings.editorFontFamily);
    root.style.setProperty("--editor-font-size", settings.editorFontSize + "px");
    root.style.setProperty("--terminal-font-family", settings.terminalFontFamily);
    root.style.setProperty("--terminal-font-size", settings.terminalFontSize + "px");
    applyInterfaceSize(root, settings.interfaceSize ?? "default");
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Retain settings in memory. */ }
  }, [settings]);
  return [settings, setSettings] as const;
}
