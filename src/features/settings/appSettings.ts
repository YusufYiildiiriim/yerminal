import { DEFAULT_LANGUAGES, normalizeEnabledLanguages } from "../editor/editorLanguages";
import { DEFAULT_TERMINAL_GPU_RENDERING, normalizeTerminalGpuRendering } from "../terminal/terminalGpuRendering";
import { DEFAULT_TERMINAL_SCROLLBACK, normalizeTerminalScrollback } from "../terminal/terminalScrollback";
import { clampFontSize, type AppSettings, type ThemeId } from "./SettingsDialog";
import { normalizeInterfaceSize } from "./interfaceSize";

export const SETTINGS_KEY = "yerminal.app-settings.v1";
const THEME_IDS: readonly ThemeId[] = ["ember", "obsidian", "nordic", "foundry"];
const DEFAULT_SETTINGS: AppSettings = { theme: "ember", editorFontFamily: '"Cascadia Code", Consolas, monospace', editorFontSize: 13, terminalFontFamily: '"Cascadia Code", Consolas, monospace', terminalFontSize: 13, quickOpenScope: "active", rootFolderExpansion: "single", autoSave: false, agentUsageEnabled: false, editorMinimap: true, enabledLanguages: DEFAULT_LANGUAGES, languageSetupComplete: false, interfaceSize: "default", terminalUseDefaults: false, terminalDefaultPath: "", terminalDefaultGroup: "", terminalRestoreOnStartup: true, terminalAgentNotifications: true, terminalDetectIdleAgents: true, terminalScrollback: DEFAULT_TERMINAL_SCROLLBACK, terminalGpuRendering: DEFAULT_TERMINAL_GPU_RENDERING, appsPerWorkspace: false };
export function readAppSettings(): AppSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return {
      theme: THEME_IDS.includes(raw.theme) ? raw.theme : "ember",
      editorFontFamily: typeof raw.editorFontFamily === "string" && raw.editorFontFamily.trim() ? raw.editorFontFamily : DEFAULT_SETTINGS.editorFontFamily,
      terminalFontFamily: typeof raw.terminalFontFamily === "string" && raw.terminalFontFamily.trim() ? raw.terminalFontFamily : DEFAULT_SETTINGS.terminalFontFamily,
      editorFontSize: typeof raw.editorFontSize === "number" && Number.isFinite(raw.editorFontSize) ? clampFontSize(raw.editorFontSize) : DEFAULT_SETTINGS.editorFontSize,
      terminalFontSize: typeof raw.terminalFontSize === "number" && Number.isFinite(raw.terminalFontSize) ? clampFontSize(raw.terminalFontSize) : DEFAULT_SETTINGS.terminalFontSize,
      quickOpenScope: raw.quickOpenScope === "all" ? "all" : "active",
      rootFolderExpansion: raw.rootFolderExpansion === "independent" ? "independent" : "single",
      autoSave: raw.autoSave === true,
      agentUsageEnabled: raw.agentUsageEnabled === true,
      claudeStatusLine: raw.claudeStatusLine === "allowed" || raw.claudeStatusLine === "denied" ? raw.claudeStatusLine : undefined,
      editorMinimap: raw.editorMinimap !== false,
      enabledLanguages: normalizeEnabledLanguages(raw.enabledLanguages),
      languageSetupComplete: raw.languageSetupComplete === true,
      interfaceSize: normalizeInterfaceSize(raw.interfaceSize),
      terminalUseDefaults: raw.terminalUseDefaults === true,
      terminalDefaultPath: typeof raw.terminalDefaultPath === "string" ? raw.terminalDefaultPath.trim().slice(0, 500) : "",
      terminalDefaultGroup: typeof raw.terminalDefaultGroup === "string" ? raw.terminalDefaultGroup.trim().slice(0, 80) : "",
      terminalRestoreOnStartup: raw.terminalRestoreOnStartup !== false,
      terminalAgentNotifications: raw.terminalAgentNotifications !== false,
      terminalDetectIdleAgents: raw.terminalDetectIdleAgents !== false,
      terminalScrollback: normalizeTerminalScrollback(raw.terminalScrollback),
      terminalGpuRendering: normalizeTerminalGpuRendering(raw.terminalGpuRendering),
      appsPerWorkspace: raw.appsPerWorkspace === true,
    };
  } catch { return DEFAULT_SETTINGS; }
}
