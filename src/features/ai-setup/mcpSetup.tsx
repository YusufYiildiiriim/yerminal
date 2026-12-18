import { useEffect, useState } from "react";
import "../app-panel/add-with-ai.css";

/** Terminal agents whose MCP install command Yerminal shows. */
export type Agent = "claude" | "codex" | "antigravity" | "kimi" | "opencode";
export const AGENTS: { id: Agent; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity CLI" },
  { id: "kimi", label: "Kimi Code" },
  { id: "opencode", label: "OpenCode" },
];

/** The command that registers an MCP server (run with npx) in an agent. */
export function mcpAddCommand(agent: Agent, name: string, pkg: string): string {
  const cli = agent === "antigravity" ? "agy" : agent;
  const scope = agent === "claude" && name === AGENTS_MCP_NAME ? "--scope user " : "";
  const flags = agent === "kimi" ? "--transport stdio " : agent === "opencode" ? "--global " : "";
  return `${cli} mcp add ${scope}${flags}${name} -- npx -y ${pkg}`;
}

export const AGENTS_MCP_PACKAGE = "@yerminal/agents-mcp";
export const AGENTS_MCP_NAME = "yerminal-agents";
export const DESIGN_MCP_PACKAGE = "@yerminal/design-mcp";
export const DESIGN_MCP_NAME = "yerminal-design";
/** What to tell the agent so it opens design mode without being reminded of the MCP each time. */
export const DESIGN_PROMPT = "Use yerminal-design-mcp: open this project's app in Yerminal design mode (design_open), then wait for my design rounds and apply each one.";

/** A line of code (or a prompt) with a Copy button that says when it worked. */
export function CopyCode({ text, label, prompt }: { text: string; label?: string; prompt?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { setCopied(false); }, [text]);
  const copy = () => { void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => undefined); };
  return (
    <div className="add-ai-code" data-prompt={prompt ? "true" : undefined}>
      <code title={text}>{text}</code>
      <button className="add-ai-copy" type="button" aria-label={label} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}

/** Agent tabs, as the Add with AI dialog shows them. */
export function AgentTabs({ agent, onChange }: { agent: Agent; onChange: (agent: Agent) => void }) {
  return (
    <div className="add-ai-tabs" role="tablist">
      {AGENTS.map(({ id, label }) => (
        <button key={id} className="add-ai-tab" type="button" role="tab" aria-selected={agent === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

/** How to install the design MCP and the prompt that opens design mode. */
export function DesignMcpSetup({ agent }: { agent: Agent }) {
  return (
    <div className="add-ai-card">
      <h3>Design with AI</h3>
      <CopyCode text={mcpAddCommand(agent, DESIGN_MCP_NAME, DESIGN_MCP_PACKAGE)} label="Copy design MCP install command" />
      <p>Then start a design session with:</p>
      <CopyCode text={DESIGN_PROMPT} label="Copy design prompt" prompt />
    </div>
  );
}

/** How to install the sub-agent MCP: an agent in a Yerminal terminal can then start sub-agents in linked terminals. */
export function AgentsMcpSetup({ agent }: { agent: Agent }) {
  return (
    <div className="add-ai-card">
      <h3>Sub-agent terminals</h3>
      <CopyCode text={mcpAddCommand(agent, AGENTS_MCP_NAME, AGENTS_MCP_PACKAGE)} label="Copy agents MCP install command" />
      <p>Then ask the agent to start sub-agents; each opens in its own terminal under the Agents group.</p>
    </div>
  );
}

/** The design MCP setup with its own agent tabs (the design area shows it while there is no target). */
export function DesignMcpSetupPanel() {
  const [agent, setAgent] = useState<Agent>("claude");
  return (
    <div className="design-mcp-setup">
      <AgentTabs agent={agent} onChange={setAgent} />
      <DesignMcpSetup agent={agent} />
    </div>
  );
}
