import type { ReactElement } from "react";

export type ToolId = "terminal" | "explorer" | "changes" | "graph";

const toolIconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, focusable: false as const };
export const tools: { id: ToolId; label: string; icon: ReactElement }[] = [
  { id: "terminal", label: "Terminals", icon: <svg {...toolIconProps}><path d="M4 6l5 5-5 5M11 18h9" /></svg> },
  { id: "explorer", label: "Editor", icon: <svg {...toolIconProps}><path d="M9 7l-5 5 5 5M15 7l5 5-5 5" /></svg> },
  { id: "changes", label: "Git Changes", icon: <svg {...toolIconProps}><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="7" r="2" /><path d="M6 7v10M18 9a4 4 0 0 1-4 4H6" /></svg> },
  { id: "graph", label: "Git Graph", icon: <svg {...toolIconProps}><circle cx="5" cy="6" r="2" /><circle cx="5" cy="18" r="2" /><circle cx="19" cy="12" r="2" /><path d="M5 8v8M7 12h10" /></svg> },
];

export type ToolGroupId = "workspace" | "git";
export const TOOL_GROUPS: { id: ToolGroupId; label: string; toolIds: ToolId[] }[] = [
  { id: "workspace", label: "Editor / Terminal", toolIds: ["terminal", "explorer"] },
  { id: "git", label: "Git", toolIds: ["changes", "graph"] },
];
