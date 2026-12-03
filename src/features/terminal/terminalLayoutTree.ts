import type { PointerMenuItem } from "../workspace/PointerMenu";
import type { TerminalGroup } from "./terminalWorkspaceActions";
import type { LayoutNode } from "./terminalTypes";

export type LayoutRect = { x: number; y: number; width: number; height: number };
export type LayoutDividerInfo = { id: string; direction: "horizontal" | "vertical"; ratio: number; rect: LayoutRect };
export type LayoutGeometry = { panes: Map<string, LayoutRect>; dividers: LayoutDividerInfo[] };
export function buildTerminalLayout(sessionIds: string[]): LayoutNode {
  if (sessionIds.length === 0) throw new Error("A terminal layout requires at least one session.");
  if (sessionIds.length === 1) return { type: "terminal", sessionId: sessionIds[0] };
  const count = sessionIds.length;
  return {
    type: "split",
    id: crypto.randomUUID(),
    direction: "horizontal",
    ratio: 1 / count,
    children: [{ type: "terminal", sessionId: sessionIds[0] }, buildTerminalLayout(sessionIds.slice(1))],
  };
}
export function terminalViewKey(workspaceId: string, groupId: string): string {
  return `${workspaceId}/${groupId}`;
}

export function terminalMenuItems(moveTargets: TerminalGroup[], actions: { onRename: () => void; onMove: (groupId: string) => void; onSplit?: () => void; onClose: () => void }): PointerMenuItem[] {
  const items: PointerMenuItem[] = [{ label: "Rename", onSelect: actions.onRename }];
  moveTargets.forEach((group, index) => items.push({ label: `Move to ${group.name}`, onSelect: () => actions.onMove(group.id), separatorBefore: index === 0 }));
  if (actions.onSplit) items.push({ label: "Split right", onSelect: actions.onSplit, separatorBefore: moveTargets.length === 0 });
  items.push({ label: "Close", onSelect: actions.onClose, separatorBefore: true });
  return items;
}

export function splitTerminal(node: LayoutNode, sessionId: string, newSessionId: string, direction: "horizontal" | "vertical"): LayoutNode {
  if (node.type === "terminal") {
    if (node.sessionId !== sessionId) return node;
    return { type: "split", id: crypto.randomUUID(), direction, ratio: 0.5, children: [node, { type: "terminal", sessionId: newSessionId }] };
  }
  return {
    ...node,
    children: [
      splitTerminal(node.children[0], sessionId, newSessionId, direction),
      splitTerminal(node.children[1], sessionId, newSessionId, direction),
    ],
  };
}

export function removeTerminal(node: LayoutNode, sessionId: string): LayoutNode | null {
  if (node.type === "terminal") return node.sessionId === sessionId ? null : node;
  const first = removeTerminal(node.children[0], sessionId);
  const second = removeTerminal(node.children[1], sessionId);
  if (!first) return second;
  if (!second) return first;
  return { ...node, children: [first, second] };
}

export function swapTerminalPositions(node: LayoutNode, sourceId: string, targetId: string): LayoutNode {
  if (node.type === "terminal") {
    if (node.sessionId === sourceId) return { ...node, sessionId: targetId };
    if (node.sessionId === targetId) return { ...node, sessionId: sourceId };
    return node;
  }
  return { ...node, children: [swapTerminalPositions(node.children[0], sourceId, targetId), swapTerminalPositions(node.children[1], sourceId, targetId)] };
}

export function updateSplitRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === "terminal") return node;
  if (node.id === splitId) return { ...node, ratio };
  return { ...node, children: [updateSplitRatio(node.children[0], splitId, ratio), updateSplitRatio(node.children[1], splitId, ratio)] };
}

const MIN_TILED_TERMINAL_WIDTH = 280;
export function getMinimumTerminalLayoutWidth(node: LayoutNode): number {
  if (node.type === "terminal") return MIN_TILED_TERMINAL_WIDTH;
  const firstWidth = getMinimumTerminalLayoutWidth(node.children[0]);
  const secondWidth = getMinimumTerminalLayoutWidth(node.children[1]);
  if (node.direction === "vertical") return Math.max(firstWidth, secondWidth);
  const ratio = Math.max(0.01, Math.min(0.99, node.ratio));
  return Math.max(firstWidth / ratio, secondWidth / (1 - ratio));
}

export function getLayoutGeometry(root: LayoutNode): LayoutGeometry {
  const panes = new Map<string, LayoutRect>();
  const dividers: LayoutDividerInfo[] = [];
  const visit = (node: LayoutNode, rect: LayoutRect) => {
    if (node.type === "terminal") {
      panes.set(node.sessionId, rect);
      return;
    }
    dividers.push({ id: node.id, direction: node.direction, ratio: node.ratio, rect });
    if (node.direction === "horizontal") {
      const firstWidth = rect.width * node.ratio;
      visit(node.children[0], { ...rect, width: firstWidth });
      visit(node.children[1], { ...rect, x: rect.x + firstWidth, width: rect.width - firstWidth });
    } else {
      const firstHeight = rect.height * node.ratio;
      visit(node.children[0], { ...rect, height: firstHeight });
      visit(node.children[1], { ...rect, y: rect.y + firstHeight, height: rect.height - firstHeight });
    }
  };
  visit(root, { x: 0, y: 0, width: 100, height: 100 });
  return { panes, dividers };
}
