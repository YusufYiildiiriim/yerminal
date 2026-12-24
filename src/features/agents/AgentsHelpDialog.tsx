import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CopyCode } from "../ai-setup/mcpSetup";
import { LEVELS, commandLine, groupProviders, type AgentProfileDetail } from "./agentProviders";
import "../app-panel/add-with-ai.css";
import "./agents-help.css";

export type { AgentProfileDetail };

const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

function ProviderColumns({ profiles }: { profiles: AgentProfileDetail[] }) {
  const groups = useMemo(() => groupProviders(profiles), [profiles]);
  const [groupKey, setGroupKey] = useState(groups[0].key);
  const [entryKey, setEntryKey] = useState<string | null>(null);
  const group = groups.find((item) => item.key === groupKey) ?? groups[0];
  const entry = group.entries.find((item) => item.key === entryKey) ?? group.entries[0];
  const owner = entry.owner;
  const notes = owner.levelNotes ?? {};
  return (
    <div className="agents-help-columns">
      <section className="agents-help-col" aria-labelledby="agents-help-col-provider">
        <h3 id="agents-help-col-provider" className="agents-help-col-head">Provider</h3>
        <ul className="agents-help-list">
          {groups.map((item) => (
            <li key={item.key}>
              <button type="button" className="agents-help-item" aria-pressed={item.key === group.key}
                onClick={() => { setGroupKey(item.key); setEntryKey(null); }}>
                <span className="agents-help-provider-name">{item.name}</span>
                <span className="agents-help-provider-meta">{`max: ${item.maxPermission}`}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="agents-help-col" aria-labelledby="agents-help-col-model">
        <h3 id="agents-help-col-model" className="agents-help-col-head">Model</h3>
        <ul className="agents-help-list">
          {group.entries.map((item) => (
            <li key={item.key}>
              <button type="button" className="agents-help-item" aria-pressed={item.key === entry.key}
                onClick={() => setEntryKey(item.key)}>
                <span className="agents-help-model">{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="agents-help-col" aria-labelledby="agents-help-col-perms">
        <h3 id="agents-help-col-perms" className="agents-help-col-head">Permissions</h3>
        <ul className="agents-help-list agents-help-perms">
          {LEVELS.map((level) => (
            <li key={level} className="agents-help-command">
              <span className="agents-help-level">{level}</span>
              {notes[level] && <span className="agents-help-level-note">{notes[level]}</span>}
              {owner.supported.includes(level)
                ? <CopyCode text={commandLine(entry, level)} label={`Copy ${level} command for ${group.name} ${entry.label}`} />
                : <span className="agents-help-unsupported">unsupported</span>}
            </li>
          ))}
        </ul>
      </section>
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
            <ProviderColumns profiles={profiles} />
          )}
        </div>
        <div className="add-ai-footer agents-help-footer">
          <ul className="agents-help-notes">
            <li>full runs only inside .temp/ or a linked git worktree.</li>
            <li>
              Profiles may use full by default; lower one with max_permission in agents.toml.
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
