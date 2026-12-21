import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CopyCode } from "../ai-setup/mcpSetup";
import "../app-panel/add-with-ai.css";
import "./agents-help.css";

type Level = "ask" | "edits" | "full";
const LEVELS: Level[] = ["ask", "edits", "full"];

export type AgentProfileDetail = {
  id: string;
  name: string;
  command: string;
  args: string[];
  promptFlag?: string | null;
  models?: string[];
  modelFlag?: string | null;
  levelNotes?: Partial<Record<Level, string>>;
  maxPermission: Level;
  permissionArgs: Record<Level, string[]>;
  supported: Level[];
  canMain: boolean;
  canSub: boolean;
  configPath: string;
};

const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

function commandLine(profile: AgentProfileDetail, model: string | null, level: Level): string {
  const parts = [profile.command, ...profile.args];
  if (model !== null && profile.modelFlag) parts.push(profile.modelFlag, model);
  parts.push(...(profile.permissionArgs[level] ?? []));
  return parts.join(" ");
}

function ProviderRows({ profile }: { profile: AgentProfileDetail }) {
  const models = profile.models ?? [];
  const rows: (string | null)[] = models.length > 0 ? models : [null];
  const notes = profile.levelNotes ?? {};
  return (
    <>
      {rows.map((model, index) => (
        <tr key={model ?? "default"} className="agents-help-row" data-first={index === 0 ? "true" : "false"}>
          {index === 0 && (
            <th scope="rowgroup" rowSpan={rows.length} className="agents-help-provider">
              <span className="agents-help-provider-name">{profile.name}</span>
              <span className="agents-help-provider-meta">{`max: ${profile.maxPermission}`}</span>
            </th>
          )}
          <td className="agents-help-model">{model ?? "default"}</td>
          <td className="agents-help-commands">
            {LEVELS.map((level) => (
              <div key={level} className="agents-help-command">
                <span className="agents-help-level" title={notes[level]}>{level}</span>
                {profile.supported.includes(level)
                  ? <CopyCode text={commandLine(profile, model, level)} label={`Copy ${level} command for ${profile.name} ${model ?? "default"}`} />
                  : <span className="agents-help-unsupported">unsupported</span>}
              </div>
            ))}
          </td>
        </tr>
      ))}
    </>
  );
}

/** Explains the agent profiles: how each one launches, which permission levels it supports and its ceiling. */
export function AgentsHelpDialog({ onClose }: { onClose: () => void }) {
  const [profiles, setProfiles] = useState<AgentProfileDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    invoke<AgentProfileDetail[]>("list_agent_profile_details")
      .then((value) => { if (alive) setProfiles(value); })
      .catch((reason) => { if (alive) setError(String(reason)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const configPath = profiles?.[0]?.configPath;

  return (
    <div className="add-ai-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="add-ai-dialog agents-help-dialog" role="dialog" aria-modal="true" aria-labelledby="agents-help-title">
        <div className="add-ai-head">
          <div className="add-ai-heading">
            <div className="add-ai-title-row">
              <svg {...iconProps}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
              <h2 id="agents-help-title">Agents</h2>
            </div>
            <p>Agent profiles Yerminal can start, how they launch and what each permission level adds.</p>
          </div>
          <button className="add-ai-close" type="button" aria-label="Close modal" autoFocus onClick={onClose}>
            <svg {...iconProps}><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="add-ai-body agents-help-body">
          {profiles === null && error === null && <p className="agents-help-note" role="status">Loading agent profiles...</p>}
          {error !== null && <p className="agents-help-note" role="alert">{`Could not load agent profiles: ${error}`}</p>}
          {profiles !== null && profiles.length === 0 && <p className="agents-help-note">No agent profiles are configured.</p>}
          {profiles !== null && profiles.length > 0 && (
            <table className="agents-help-table" aria-label="Agent launch commands">
              <thead>
                <tr>
                  <th scope="col">Provider</th>
                  <th scope="col">Model</th>
                  <th scope="col">Commands</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => <ProviderRows key={profile.id} profile={profile} />)}
              </tbody>
            </table>
          )}
        </div>
        <div className="add-ai-footer agents-help-footer">
          <ul className="agents-help-notes">
            <li>full runs only inside .temp/ or a linked git worktree.</li>
            <li>
              Raise a profile's ceiling with max_permission in agents.toml.
              {configPath && <CopyCode text={configPath} label="Copy agents.toml path" />}
            </li>
            <li>GLM and similar are models, not CLIs: run them through OpenCode or Claude Code.</li>
          </ul>
          <button className="add-ai-button" type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
