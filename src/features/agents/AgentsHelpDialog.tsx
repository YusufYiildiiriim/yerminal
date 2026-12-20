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
  maxPermission: Level;
  permissionArgs: Record<Level, string[]>;
  supported: Level[];
  canMain: boolean;
  canSub: boolean;
  configPath: string;
};

const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

function launchLine(profile: AgentProfileDetail): string {
  return [profile.command, ...profile.args].join(" ");
}

function flagsText(profile: AgentProfileDetail, level: Level): string {
  if (!profile.supported.includes(level)) return "unsupported";
  const flags = profile.permissionArgs[level] ?? [];
  return flags.length > 0 ? flags.join(" ") : "no flag";
}

function ProfileCard({ profile }: { profile: AgentProfileDetail }) {
  return (
    <div className="add-ai-card agents-help-card">
      <div className="agents-help-card-head">
        <h3>{profile.name}</h3>
        <code className="agents-help-id">{profile.id}</code>
        <span className="agents-help-badges">
          {profile.canMain && <span className="add-ai-chip">Main agent</span>}
          {profile.canSub && <span className="add-ai-chip">Sub-agent</span>}
          {!profile.canSub && <span className="add-ai-chip">Sub-agent: ask only</span>}
          <span className="add-ai-chip">{`Max: ${profile.maxPermission}`}</span>
        </span>
      </div>
      <CopyCode text={launchLine(profile)} label={`Copy launch command for ${profile.name}`} />
      <table className="agents-help-levels" aria-label={`Permission flags for ${profile.name}`}>
        <tbody>
          {LEVELS.map((level) => (
            <tr key={level} data-supported={profile.supported.includes(level) ? "true" : "false"}>
              <th scope="row">{level}</th>
              <td><code>{flagsText(profile, level)}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
      <div className="add-ai-dialog" role="dialog" aria-modal="true" aria-labelledby="agents-help-title">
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
        <div className="add-ai-body">
          {profiles === null && error === null && <p className="agents-help-note" role="status">Loading agent profiles...</p>}
          {error !== null && <p className="agents-help-note" role="alert">{`Could not load agent profiles: ${error}`}</p>}
          {profiles !== null && profiles.length === 0 && <p className="agents-help-note">No agent profiles are configured.</p>}
          {profiles?.map((profile) => <ProfileCard key={profile.id} profile={profile} />)}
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
