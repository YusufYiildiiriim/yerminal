import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./add-with-ai.css";
import { AgentTabs, AgentsMcpSetup, CopyCode, DesignMcpSetup, mcpAddCommand, type Agent } from "../ai-setup/mcpSetup";

type BridgeStatus = { listening: boolean; endpoint: string };

const MCP_PACKAGE = "@yerminal/apps-mcp";
const TOOLS = ["find_apps", "list_apps", "add_app"];
const STEPS = ["Install MCP", "Ask your agent", "Approve in Yerminal"];
const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

/** The "Add apps with AI" setup modal: how to install the apps MCP in a terminal agent, and whether the bridge is up. */
export function AddWithAiDialog({ onClose }: { onClose: () => void }) {
  const [agent, setAgent] = useState<Agent>("claude");
  const [status, setStatus] = useState<BridgeStatus | null>(null);

  useEffect(() => {
    let alive = true;
    invoke<BridgeStatus>("bridge_status").then((value) => { if (alive) setStatus(value); }).catch(() => { if (alive) setStatus(null); });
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

  return (
    <div className="add-ai-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="add-ai-dialog" role="dialog" aria-modal="true" aria-labelledby="add-ai-title">
        <div className="add-ai-head">
          <div className="add-ai-heading">
            <div className="add-ai-title-row">
              <svg {...iconProps}><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /></svg>
              <h2 id="add-ai-title">Add apps with AI</h2>
            </div>
            <p>Your terminal agent finds the app, Yerminal asks you before adding it.</p>
          </div>
          <button className="add-ai-close" type="button" aria-label="Close modal" onClick={onClose}>
            <svg {...iconProps}><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="add-ai-body">
          <div className="add-ai-steps">
            {STEPS.map((label, index) => (
              <div key={label} className="add-ai-step" data-current={index === 0 ? "true" : undefined}>
                <span className="add-ai-step-number">{index + 1}</span>
                <span className="add-ai-step-label">{label}</span>
              </div>
            ))}
          </div>
          <AgentTabs agent={agent} onChange={setAgent} />
          <div className="add-ai-card">
            <h3>Install the add-apps MCP</h3>
            <CopyCode text={mcpAddCommand(agent, "yerminal-apps", MCP_PACKAGE)} />
            <p>Runs only on this computer. Talks to Yerminal over a local connection.</p>
            {status && (
              <div className="add-ai-status" role="status">
                <span className="add-ai-dot" data-on={status.listening ? "true" : "false"} />
                <span>{status.listening ? `Yerminal bridge ready · ${status.endpoint}` : "Yerminal bridge is not running"}</span>
              </div>
            )}
          </div>
          <div className="add-ai-card">
            <h3>Then ask in your terminal</h3>
            <div className="add-ai-prompt">add Docker Desktop to my Yerminal apps</div>
            <div className="add-ai-tools">
              <span className="add-ai-tools-label">Tools:</span>
              {TOOLS.map((tool) => <span key={tool} className="add-ai-chip">{tool}</span>)}
            </div>
          </div>
          <DesignMcpSetup agent={agent} />
          <AgentsMcpSetup agent={agent} />
        </div>
        <div className="add-ai-footer">
          <span>Nothing is added without your approval.</span>
          <button className="add-ai-button" type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
