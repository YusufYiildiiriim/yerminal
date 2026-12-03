import { tools, type ToolId, type ToolGroupId } from "./toolDefinitions";

export function PrimaryToolSwitch({ group, activeTool, onToolClick }: { group: { id: ToolGroupId; label: string; toolIds: ToolId[] }; activeTool: ToolId; onToolClick: (toolId: ToolId, clickCount: number) => void }) {
  return <div className="tool-primary-switch" role="tablist" aria-label={group.label}>
    {tools.filter((tool) => group.toolIds.includes(tool.id)).map((tool) => <button key={tool.id} role="tab" className={`tool-primary-switch-item${activeTool === tool.id ? " selected" : ""}`} type="button" aria-selected={activeTool === tool.id} title={`${tool.label} · Double-click to toggle panel`} onClick={(event) => onToolClick(tool.id, event.detail)}>
      <span className="tool-sidebar-icon" aria-hidden="true">{tool.icon}</span>
      <span className="tool-primary-switch-label">{tool.label}</span>
    </button>)}
  </div>;
}
