import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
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

function ProviderDetail({ profile }: { profile: AgentProfileDetail }) {
  const models = profile.models ?? [];
  const rows: (string | null)[] = models.length > 0 ? models : [null];
  const notes = profile.levelNotes ?? {};
  return (
    <div className="agents-help-detail" role="tabpanel" id="agents-help-panel" aria-labelledby={`agents-help-tab-${profile.id}`}>
      <div className="agents-help-card-head">
        <h3>{profile.name}</h3>
        <code className="agents-help-id">{profile.id}</code>
        <span className="agents-help-badges">
          {profile.canMain && <span className="add-ai-chip">Main agent</span>}
          {profile.canSub ? <span className="add-ai-chip">Sub-agent</span> : <span className="add-ai-chip">Sub-agent: ask only</span>}
          <span className="add-ai-chip">{`Max: ${profile.maxPermission}`}</span>
        </span>
      </div>
      <div className="add-ai-card">
        <h3>Permission levels</h3>
        <dl className="agents-help-levels" aria-label={`Permission levels for ${profile.name}`}>
          {LEVELS.map((level) => (
            <div key={level} data-supported={profile.supported.includes(level) ? "true" : "false"}>
              <dt>{level}</dt>
              <dd>{profile.supported.includes(level) ? (notes[level] ?? "No description.") : "unsupported"}</dd>
            </div>
          ))}
        </dl>
        <p>{`Ceiling: ${profile.maxPermission}. Raise it with max_permission in agents.toml.`}</p>
      </div>
      <div className="add-ai-card">
        <h3>Models</h3>
        <p>{`Permissions are per provider: every model of ${profile.name} uses the same flags.`}</p>
        <div className="agents-help-table-wrap">
          <table className="agents-help-matrix" aria-label={`Launch commands for ${profile.name}`}>
            <thead>
              <tr>
                <th scope="col">Model</th>
                {LEVELS.map((level) => <th key={level} scope="col">{level}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((model) => (
                <tr key={model ?? "default"}>
                  <th scope="row">{model ?? "default model"}</th>
                  {LEVELS.map((level) => (
                    <td key={level}>
                      {profile.supported.includes(level)
                        ? <CopyCode text={commandLine(profile, model, level)} label={`Copy ${level} command for ${model ?? "default model"}`} />
                        : <span className="agents-help-unsupported">unsupported</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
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

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = profiles?.find((p) => p.id === selectedId) ?? profiles?.[0] ?? null;

  const onListKey = (event: ReactKeyboardEvent) => {
    if (!profiles || profiles.length === 0) return;
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const index = Math.max(0, profiles.findIndex((p) => p.id === selected?.id));
    const next = profiles[(index + delta + profiles.length) % profiles.length];
    setSelectedId(next.id);
    document.getElementById(`agents-help-tab-${next.id}`)?.focus();
  };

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
            <div className="agents-help-columns">
              <div className="agents-help-list" role="tablist" aria-orientation="vertical" aria-label="Agent providers" onKeyDown={onListKey}>
                {profiles.map((profile) => (
                  <button
                    key={profile.id}
                    id={`agents-help-tab-${profile.id}`}
                    className="agents-help-item"
                    type="button"
                    role="tab"
                    aria-selected={profile.id === selected?.id}
                    aria-controls="agents-help-panel"
                    tabIndex={profile.id === selected?.id ? 0 : -1}
                    onClick={() => setSelectedId(profile.id)}
                  >
                    {profile.name}
                  </button>
                ))}
              </div>
              {selected && <ProviderDetail profile={selected} />}
            </div>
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
