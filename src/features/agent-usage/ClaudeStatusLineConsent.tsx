import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { AppSettings } from "../settings/SettingsDialog";
import { ConfirmDialog } from "../terminal/TerminalConfirmDialog";
import { useTerminalConfirmRequest } from "../terminal/terminalConfirm";
import { configureClaudeStatusLine, useClaudeStatusLineReport } from "./claudeStatusLine";

type Props = {
  settings: AppSettings;
  onSettingsChange: Dispatch<SetStateAction<AppSettings>>;
  /** Another dialog is open; the question waits for it. */
  blocked: boolean;
};

/**
 * Keeps the Claude status line in step with the settings, and asks once before Claude Code's settings file is changed.
 * Escape counts as "Not now". The answer can be changed in Settings > Terminal.
 */
export function ClaudeStatusLineConsent({ settings, onSettingsChange, blocked }: Props) {
  const report = useClaudeStatusLineReport();
  const closeWarningOpen = useTerminalConfirmRequest() !== null;
  const [ready, setReady] = useState(false);
  const enabled = settings.agentUsageEnabled && settings.claudeStatusLine === "allowed";

  useEffect(() => {
    if (!isTauri()) return;
    let current = true;
    void configureClaudeStatusLine(enabled).then(() => { if (current) setReady(true); });
    return () => { current = false; };
  }, [enabled]);

  const file = report?.settingsFile ?? "~/.claude/settings.json";
  const request = useMemo(() => ({
    title: "Show Claude limits?",
    message: `To show your 5-hour and weekly Claude limits, yerminal needs to add a status line command to Claude Code's settings file:\n${file}\n\n`
      + "Claude Code then runs this command in every session and hands it the limit percentages. They stay on this computer. No sign-in or API key is needed. Claude Code may show an empty line below its prompt.\n\n"
      + "Turning off Agent usage or Claude limits in Settings removes the command again.",
    confirmLabel: "Allow",
    cancelLabel: "Not now",
  }), [file]);
  const answer = useCallback((allowed: boolean) => {
    onSettingsChange((current) => ({ ...current, claudeStatusLine: allowed ? "allowed" : "denied" }));
  }, [onSettingsChange]);

  if (!ready || !settings.agentUsageEnabled || settings.claudeStatusLine || blocked || closeWarningOpen) return null;
  return <ConfirmDialog request={request} onAnswer={answer} />;
}
