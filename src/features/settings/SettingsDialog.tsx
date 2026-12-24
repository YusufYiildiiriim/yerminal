import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import "./settings.css";
import { ReleaseNotesDialog } from "../releaseNotes/ReleaseNotesDialog";
import { AboutSection, ReleaseSection } from "./SettingsAboutRelease";
import { DEFAULT_LANGUAGES, EDITOR_LANGUAGES, type EditorLanguageId } from "../editor/editorLanguages";
import { INTERFACE_SIZES, type InterfaceSize } from "./interfaceSize";
import { claudeStatusLineProblem, useClaudeStatusLineReport } from "../agent-usage/claudeStatusLine";
import { DEFAULT_TERMINAL_SCROLLBACK, normalizeTerminalScrollback, TERMINAL_SCROLLBACK_OPTIONS } from "../terminal/terminalScrollback";
import { normalizeTerminalGpuRendering } from "../terminal/terminalGpuRendering";

export type ThemeId = "ember" | "obsidian" | "nordic" | "foundry";
export type AppSettings = { theme: ThemeId; editorFontFamily: string; editorFontSize: number; terminalFontFamily: string; terminalFontSize: number; quickOpenScope: "active" | "all"; rootFolderExpansion?: "single" | "independent"; autoSave: boolean; agentUsageEnabled: boolean; claudeStatusLine?: "allowed" | "denied"; editorMinimap?: boolean; enabledLanguages?: readonly EditorLanguageId[]; languageSetupComplete?: boolean; interfaceSize?: InterfaceSize; terminalUseDefaults?: boolean; terminalDefaultPath?: string; terminalDefaultGroup?: string; terminalRestoreOnStartup?: boolean; terminalAgentNotifications?: boolean; terminalDetectIdleAgents?: boolean; terminalScrollback?: number; terminalGpuRendering?: boolean; appsPerWorkspace?: boolean };
/** Supported font sizes (px) for the editor and terminal; also used when loading stored settings. */
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 32;
export function clampFontSize(value: number): number {
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, value));
}
type Shortcut = { keys: string; label: string };
export type SectionId = "editor" | "languages" | "explorer" | "terminal" | "apps" | "appearance" | "shortcuts" | "release" | "about";
type Props = { initialSection?: SectionId; settings: AppSettings; shortcuts: readonly Shortcut[]; onSettingsChange: (value: AppSettings) => void; onClose: () => void };
type SettingRow = { id: string; section: SectionId; label: string; description?: string; control: ReactNode };

/** Settings sections in nav order. Release and About follow a divider and have no setting rows. */
const sections: { id: SectionId; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "editor", label: "Editor" },
  { id: "languages", label: "Languages" },
  { id: "explorer", label: "Explorer" },
  { id: "terminal", label: "Terminal" },
  { id: "apps", label: "Apps" },
  { id: "shortcuts", label: "Keyboard shortcuts" },
  { id: "release", label: "Release" },
  { id: "about", label: "About" },
];
const themes: { id: ThemeId; label: string; short: string }[] = [
  { id: "ember", label: "Ember", short: "Ember" },
  { id: "obsidian", label: "Obsidian Atelier", short: "Obsidian" },
  { id: "nordic", label: "Nordic Glass", short: "Nordic" },
  { id: "foundry", label: "Foundry", short: "Foundry" },
];

const interfaceSizeLabels: Record<InterfaceSize, string> = { small: "Small", default: "Default", large: "Large" };
export function SettingsDialog({ settings, shortcuts, onSettingsChange, onClose, initialSection = "appearance" }: Props) {
  const [section, setSection] = useState<SectionId>(initialSection);
  const [query, setQuery] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  /** The version notes view replaces this dialog while open; Escape there returns here. */
  const [allNotesOpen, setAllNotesOpen] = useState(false);
  const allNotesRef = useRef<HTMLButtonElement>(null);
  /** Set when the notes view closes, so focus goes back to the button that opened it. */
  const focusAllNotesOnReturn = useRef(false);
  useEffect(() => {
    if (allNotesOpen) return;
    if (focusAllNotesOnReturn.current) { focusAllNotesOnReturn.current = false; allNotesRef.current?.focus(); }
    else closeRef.current?.focus();
    // A question on top of Settings takes Escape for itself.
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector('[role="alertdialog"]')) { event.preventDefault(); event.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, allNotesOpen]);

  const enabledLanguages = settings.enabledLanguages ?? DEFAULT_LANGUAGES;
  const claudeProblem = claudeStatusLineProblem(useClaudeStatusLineReport());
  const rows: SettingRow[] = [
    ...EDITOR_LANGUAGES.map((language): SettingRow => ({ id: "language-" + language.id, section: "languages", label: language.label, control: <input className="settings-toggle" type="checkbox" aria-label={"Enable " + language.label} checked={enabledLanguages.includes(language.id)} onChange={(event) => onSettingsChange({ ...settings, languageSetupComplete: true, enabledLanguages: event.currentTarget.checked ? [...enabledLanguages, language.id] : enabledLanguages.filter((id) => id !== language.id) })} /> })),
    { id: "theme", section: "appearance", label: "Theme", description: "Colors for the whole window.", control: <div className="settings-seg" role="group" aria-label="Theme">{themes.map((theme) => <button key={theme.id} type="button" aria-label={theme.label} aria-pressed={settings.theme === theme.id} onClick={() => onSettingsChange({ ...settings, theme: theme.id })}>{theme.short}</button>)}</div> },
    { id: "interface-size", section: "appearance", label: "Interface size", description: "Text size for the window. Editor and terminal fonts keep their own size.", control: <div className="settings-seg" role="group" aria-label="Interface size">{INTERFACE_SIZES.map((size) => <button key={size} type="button" aria-label={interfaceSizeLabels[size]} aria-pressed={(settings.interfaceSize ?? "default") === size} onClick={() => onSettingsChange({ ...settings, interfaceSize: size })}>{interfaceSizeLabels[size]}</button>)}</div> },
    { id: "editor-font-family", section: "editor", label: "Font family", description: "Used by the code editor.", control: <input className="settings-text" type="text" aria-label="Editor font family" value={settings.editorFontFamily} maxLength={250} onChange={(event) => onSettingsChange({ ...settings, editorFontFamily: event.currentTarget.value })} /> },
    { id: "editor-font-size", section: "editor", label: "Font size", description: "Editor text size in pixels.", control: <span className="settings-number"><input type="number" aria-label="Editor font size" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} value={settings.editorFontSize} onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) onSettingsChange({ ...settings, editorFontSize: clampFontSize(value) }); }} />px</span> },
    { id: "editor-minimap", section: "editor", label: "Minimap", description: "Show the code overview on the right edge of the editor. Open editors update at once.", control: <input className="settings-toggle" type="checkbox" aria-label="Editor minimap" checked={settings.editorMinimap !== false} onChange={(event) => onSettingsChange({ ...settings, editorMinimap: event.currentTarget.checked })} /> },
    { id: "auto-save", section: "editor", label: "Auto Save", description: "Save edited workspace files 1 second after typing stops. Ctrl+S still saves immediately.", control: <input className="settings-toggle" type="checkbox" aria-label="Auto Save" checked={settings.autoSave} onChange={(event) => onSettingsChange({ ...settings, autoSave: event.currentTarget.checked })} /> },
    { id: "quick-open-scope", section: "editor", label: "Quick Open scope", description: "Choose which workspace folders Ctrl+P searches.", control: <select className="settings-select" aria-label="Quick Open scope" value={settings.quickOpenScope} onChange={(event) => onSettingsChange({ ...settings, quickOpenScope: event.currentTarget.value === "all" ? "all" : "active" })}><option value="active">Active workspace</option><option value="all">All workspaces</option></select> },
    { id: "collapse-folders", section: "explorer", label: "Root folders", description: "Whether opening one workspace root closes the other open roots. Folders inside a root always open independently.", control: <select className="settings-select" aria-label="Root folders" value={settings.rootFolderExpansion === "independent" ? "independent" : "single"} onChange={(event) => onSettingsChange({ ...settings, rootFolderExpansion: event.currentTarget.value === "independent" ? "independent" : "single" })}><option value="single">Expand one at a time</option><option value="independent">Expand independently</option></select> },
    { id: "terminal-font-family", section: "terminal", label: "Font family", description: "Used by every terminal.", control: <input className="settings-text" type="text" aria-label="Terminal font family" value={settings.terminalFontFamily} maxLength={250} onChange={(event) => onSettingsChange({ ...settings, terminalFontFamily: event.currentTarget.value })} /> },
    { id: "terminal-font-size", section: "terminal", label: "Font size", description: "Terminal text size in pixels.", control: <span className="settings-number"><input type="number" aria-label="Terminal font size" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} value={settings.terminalFontSize} onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) onSettingsChange({ ...settings, terminalFontSize: clampFontSize(value) }); }} />px</span> },
    { id: "terminal-scrollback", section: "terminal", label: "Scrollback", description: "Lines each terminal keeps for scrolling back. Lower uses less memory.", control: <select className="settings-select" aria-label="Scrollback" value={settings.terminalScrollback ?? DEFAULT_TERMINAL_SCROLLBACK} onChange={(event) => onSettingsChange({ ...settings, terminalScrollback: normalizeTerminalScrollback(Number(event.currentTarget.value)) })}>{TERMINAL_SCROLLBACK_OPTIONS.map((lines) => <option key={lines} value={lines}>{lines.toLocaleString("en-US")} lines</option>)}</select> },
    { id: "terminal-gpu-rendering", section: "terminal", label: "GPU rendering", description: "Draw terminals with WebGL. Turn off if text looks wrong on your graphics card.", control: <input className="settings-toggle" type="checkbox" aria-label="GPU rendering" checked={normalizeTerminalGpuRendering(settings.terminalGpuRendering)} onChange={(event) => onSettingsChange({ ...settings, terminalGpuRendering: event.currentTarget.checked })} /> },
    { id: "terminal-restore", section: "terminal", label: "Restore terminals on startup", description: "Start the terminals that were open last time, with their names and folders. Output and running programs are not restored.", control: <input className="settings-toggle" type="checkbox" aria-label="Restore terminals on startup" checked={settings.terminalRestoreOnStartup !== false} onChange={(event) => onSettingsChange({ ...settings, terminalRestoreOnStartup: event.currentTarget.checked })} /> },
    { id: "terminal-agent-notifications", section: "terminal", label: "Agent notifications", description: "Show a desktop notification and a badge when an agent in a terminal you are not looking at asks for attention.", control: <input className="settings-toggle" type="checkbox" aria-label="Agent notifications" checked={settings.terminalAgentNotifications !== false} onChange={(event) => onSettingsChange({ ...settings, terminalAgentNotifications: event.currentTarget.checked })} /> },
    { id: "terminal-detect-idle-agents", section: "terminal", label: "Detect idle agents (heuristic)", description: "Also notify when a running program goes quiet after a burst of output. Can misfire for programs that are not agents.", control: <input className="settings-toggle" type="checkbox" aria-label="Detect idle agents (heuristic)" disabled={settings.terminalAgentNotifications === false} checked={settings.terminalDetectIdleAgents !== false} onChange={(event) => onSettingsChange({ ...settings, terminalDetectIdleAgents: event.currentTarget.checked })} /> },
    { id: "terminal-use-defaults", section: "terminal", label: "Use defaults when opening a terminal", description: "On: new terminals use the default path and group below without asking. Off: opening a terminal asks for the folder and group first.", control: <input className="settings-toggle" type="checkbox" aria-label="Use defaults when opening a terminal" checked={settings.terminalUseDefaults === true} onChange={(event) => onSettingsChange({ ...settings, terminalUseDefaults: event.currentTarget.checked })} /> },
    { id: "terminal-default-path", section: "terminal", label: "Terminal default path", description: "Folder for new terminals while defaults are used. Empty keeps the workspace root.", control: <input className="settings-text" type="text" aria-label="Terminal default path" placeholder="Workspace root" value={settings.terminalDefaultPath ?? ""} maxLength={500} onChange={(event) => onSettingsChange({ ...settings, terminalDefaultPath: event.currentTarget.value })} /> },
    { id: "terminal-default-group", section: "terminal", label: "Terminal default group", description: "Group for new terminals while defaults are used. Empty keeps the active group. A name that matches no group creates one.", control: <input className="settings-text" type="text" aria-label="Terminal default group" placeholder="Active group" value={settings.terminalDefaultGroup ?? ""} maxLength={80} onChange={(event) => onSettingsChange({ ...settings, terminalDefaultGroup: event.currentTarget.value })} /> },
    { id: "apps-per-workspace", section: "apps", label: "Apps per workspace", description: "Each workspace keeps its own apps, marks and placement. Switching workspaces hides the other workspace's app windows; they stay open and come back with it.", control: <input className="settings-toggle" type="checkbox" aria-label="Apps per workspace" checked={settings.appsPerWorkspace === true} onChange={(event) => onSettingsChange({ ...settings, appsPerWorkspace: event.currentTarget.checked })} /> },
    { id: "agent-usage", section: "terminal", label: "Agent usage", description: "Reads local Codex and Claude Code log files to show token use and limits. Nothing is sent over the network.", control: <input className="settings-toggle" type="checkbox" aria-label="Agent usage" checked={settings.agentUsageEnabled} onChange={(event) => onSettingsChange({ ...settings, agentUsageEnabled: event.currentTarget.checked })} /> },
    { id: "claude-limits", section: "terminal", label: "Claude limits", description: "Adds a status line command to Claude Code's settings.json to read your 5-hour and weekly limits. Turning this or Agent usage off removes it. A status line of your own is never replaced." + (claudeProblem ? " " + claudeProblem : ""), control: <input className="settings-toggle" type="checkbox" aria-label="Claude limits" disabled={!settings.agentUsageEnabled} checked={settings.claudeStatusLine === "allowed"} onChange={(event) => onSettingsChange({ ...settings, claudeStatusLine: event.currentTarget.checked ? "allowed" : "denied" })} /> },
    ...shortcuts.map((shortcut) => ({ id: "shortcut-" + shortcut.keys + "-" + shortcut.label, section: "shortcuts" as const, label: shortcut.label, control: <kbd className="settings-kbd">{shortcut.keys}</kbd> })),
  ];

  const needle = query.trim().toLowerCase();
  const visibleRows = (id: SectionId) => rows.filter((row) => row.section === id && (!needle || row.label.toLowerCase().includes(needle)));
  const anyVisible = !needle || sections.some((item) => visibleRows(item.id).length > 0);

  /** One page at a time: picking a section shows only that section. A search shows matches from every section. */
  const selectSection = (id: SectionId) => {
    setSection(id);
    if (mainRef.current) mainRef.current.scrollTop = 0;
  };

  useEffect(() => { setSection(initialSection); }, [initialSection]);

  if (allNotesOpen) return <ReleaseNotesDialog onClose={() => { focusAllNotesOnReturn.current = true; setAllNotesOpen(false); }} />;

  return <div className="settings-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
      <header className="settings-head">
        <h2 id="settings-heading">Settings</h2>
        <input type="search" className="settings-search" placeholder="Search settings" aria-label="Search settings" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        <button ref={closeRef} type="button" className="settings-close" aria-label="Close settings" title="Close (Esc)" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.map((item) => <Fragment key={item.id}>
            {item.id === "release" && <div className="settings-nav-divider" role="separator" />}
            <button type="button" aria-current={section === item.id ? "true" : undefined} onClick={() => selectSection(item.id)}>{item.label}</button>
          </Fragment>)}
        </nav>
        <div className="settings-main" ref={mainRef}>
          {sections.map((item) => {
            if (!needle && item.id !== section) return null;
            if (item.id === "release" || item.id === "about") {
              if (needle) return null;
              return <div key={item.id}>
                {item.id === "release" ? <ReleaseSection onOpenAllNotes={() => setAllNotesOpen(true)} allNotesRef={allNotesRef} /> : <AboutSection />}
              </div>;
            }
            const list = visibleRows(item.id);
            if (list.length === 0) return null;
            return <section key={item.id} className="settings-section" aria-labelledby={"settings-section-" + item.id}>
              <h3 id={"settings-section-" + item.id}>{item.label}</h3>
              {item.id === "languages" && <p>Languages load locally when a file is opened. Disabled languages open as plain text. Completion uses words from the current file.</p>}
              {list.map((row) => <div className="settings-row" key={row.id}>
                <div className="settings-row-text"><b>{row.label}</b>{row.description && <span>{row.description}</span>}</div>
                <div className="settings-row-control">{row.control}</div>
              </div>)}
            </section>;
          })}
          {!anyVisible && <p className="settings-empty">No settings match "{query.trim()}".</p>}
        </div>
      </div>
      <footer className="settings-foot">
        <span>Changes apply instantly</span>
        <button type="button" className="settings-done" onClick={onClose}>Done</button>
      </footer>
    </section>
  </div>;
}
