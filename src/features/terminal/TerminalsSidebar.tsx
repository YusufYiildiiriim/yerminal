import { displayPath } from "./displayPath";
import { useCallback, useEffect, useRef, useState } from "react";
import { terminalMenuItems } from "./terminalLayoutTree";
import type { TerminalGroup } from "./terminalWorkspaceActions";
import type { TerminalSession, TerminalWorkspace } from "./terminalTypes";
import { TerminalSidebarName, TerminalSidebarNameEditor } from "./TerminalSidebarName";
import { TerminalResourceStat } from "./TerminalResourceStat";
import { AGENT_TREE_MAX_INDENT, agentDotStatus, agentTreeGuides, agentTreeRows, withParentStandIns, type AgentTreeRow } from "../agents/agentTerminals";
import { TerminalAttentionBadge } from "./TerminalAttentionBadge";
import { TerminalResourceSummary } from "./TerminalResourceSummary";
import { useTerminalResourcePoll } from "./useTerminalResourcePoll";
import { ActionMenu, type ActionMenuItem } from "../workspace/ActionMenu";
import { PointerMenu, type PointerMenuTarget } from "../workspace/PointerMenu";
import { AgentsHelpDialog } from "../agents/AgentsHelpDialog";
import "./terminals-sidebar.css";

type Props = {
  workspaces: TerminalWorkspace[]; activeWorkspaceId: string; folders: string[]; activePath: string;
  onActivateWorkspace: (id: string) => void; onCreateWorkspace: () => void; onOpenFolder: () => void; onOpenWorkspace: () => void;
  onRenameWorkspace: () => void; onDeleteWorkspace: () => void; onAddFolder: () => void;
  onActivateFolder: (path: string) => void; onRemoveFolder: (path: string) => void; onOpenTerminalHere: (path: string) => void;
  terminalGroups: TerminalGroup[]; activeTerminalGroupId: string; activeTerminalId: string; terminals: TerminalSession[];
  onCreateTerminalGroup: () => void; onCloseTerminalGroup: (groupId: string) => void; onDeleteTerminalGroup: (groupId: string) => void;
  onRenameTerminalGroup: (workspaceId: string, groupId: string, name: string) => void; onSelectTerminalGroup: (groupId: string) => void;
  onSelectTerminal: (groupId: string, terminalId: string) => void; onAddTerminal: () => void; onAddTerminalToGroup?: (groupId: string) => void;
  onRenameTerminal: (groupId: string, terminal: TerminalSession) => void; onRenameTerminalName: (terminalId: string, name: string) => void;
  onMoveTerminal: (terminalId: string, groupId: string) => void; onCloseTerminal: (terminalId: string) => void;
};

function workingDirectoryLine(terminal: TerminalSession): string {
  const directory = displayPath(terminal.workingDirectory);
  if (!terminal.exited) return directory ?? "";
  return directory ? `${directory} · exited` : "exited";
}

/** Parents whose sub-agent rows are folded. Kept for the app session (the sidebar may unmount); rows start unfolded. */
const foldedAgentParents = new Set<string>();

/** The terminals-mode sidebar body: group selector, the selected group's terminal cards and the folder + add buttons. */
export function TerminalsSidebar(props: Props) {
  const { terminalGroups, activeTerminalGroupId, activeTerminalId, terminals, activeWorkspaceId } = props;
  useTerminalResourcePoll(terminals.map((terminal) => terminal.id));
  const [renamingTerminalId, setRenamingTerminalId] = useState<string | null>(null);
  const [terminalMenu, setTerminalMenu] = useState<PointerMenuTarget | null>(null);
  const closeTerminalMenu = useCallback(() => setTerminalMenu(null), []);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState("");
  const groupInputRef = useRef<HTMLInputElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const [, setFoldVersion] = useState(0);
  const toggleFolded = (parentId: string) => {
    if (!foldedAgentParents.delete(parentId)) foldedAgentParents.add(parentId);
    setFoldVersion((version) => version + 1);
  };
  useEffect(() => {
    if (!renamingGroupId) return;
    groupInputRef.current?.focus();
    groupInputRef.current?.select();
  }, [renamingGroupId]);

  const group = terminalGroups.find((item) => item.id === activeTerminalGroupId) ?? terminalGroups[0];
  const totalTerminals = terminalGroups.reduce((sum, item) => sum + item.terminalIds.length, 0);
  const terminalsOf = (item: TerminalGroup) => item.terminalIds.map((id) => terminals.find((terminal) => terminal.id === id)).filter((terminal): terminal is TerminalSession => Boolean(terminal));

  const saveGroupName = (item: TerminalGroup) => {
    const name = groupDraft.trim();
    if (name) props.onRenameTerminalGroup(activeWorkspaceId, item.id, name);
    setRenamingGroupId(null);
  };

  // Every group row carries its own "..." menu; pressing the row itself only selects the group.
  const groupMenuItems = (item: TerminalGroup, active: boolean): ActionMenuItem[] => {
    const items: ActionMenuItem[] = [
      { label: "Add terminal", onSelect: () => (active || !props.onAddTerminalToGroup ? props.onAddTerminal() : props.onAddTerminalToGroup(item.id)) },
      { label: "Rename group", onSelect: () => { setGroupDraft(item.name); setRenamingGroupId(item.id); } },
    ];
    if (terminalGroups.length > 1) {
      items.push({ label: "Close group", onSelect: () => props.onCloseTerminalGroup(item.id) });
      items.push({ label: "Close group and terminals", onSelect: () => props.onDeleteTerminalGroup(item.id) });
    }
    items.push({ label: "New group", onSelect: props.onCreateTerminalGroup });
    return items;
  };

  // First run (Stitch): no folder and no terminal yet, so the sidebar only offers to open a folder.
  if (props.folders.length === 0 && terminals.length === 0 && terminalGroups.length <= 1 && props.workspaces.length <= 1) return <div className="ts-body">
    <span className="ts-label">No workspace yet</span>
    <button className="ts-open-folder" type="button" onClick={props.onOpenFolder}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" /></svg>Open a folder
    </button>
  </div>;

  const openMenuFor = (item: TerminalGroup, terminal: TerminalSession) => (event: { preventDefault: () => void; clientX: number; clientY: number }) => {
    event.preventDefault();
    setTerminalMenu({ x: event.clientX, y: event.clientY, label: `${terminal.name} actions`, items: terminalMenuItems(terminalGroups.filter((other) => other.id !== item.id), { onRename: () => props.onRenameTerminal(item.id, terminal), onMove: (groupId) => props.onMoveTerminal(terminal.id, groupId), onClose: () => props.onCloseTerminal(terminal.id) }) });
  };

  // A plain top-level terminal: the bordered card.
  const renderCard = (item: TerminalGroup, terminal: TerminalSession) => {
    const renaming = renamingTerminalId === terminal.id;
    const selected = terminal.id === activeTerminalId;
    const openMenu = openMenuFor(item, terminal);
    const contents = <>
      <span className="ts-card-head">
        <span className="ts-dot" data-status={terminal.exited ? "exited" : selected ? "running" : "idle"} aria-hidden="true" />
        {renaming
          ? <TerminalSidebarNameEditor name={terminal.name} onRename={(name) => props.onRenameTerminalName(terminal.id, name)} onDone={() => setRenamingTerminalId(null)} />
          : <TerminalSidebarName name={terminal.name} onEdit={() => setRenamingTerminalId(terminal.id)} />}
        <TerminalAttentionBadge sessionId={terminal.id} />
        {!renaming && <TerminalResourceStat sessionId={terminal.id} />}
      </span>
      {!renaming && <span className="ts-card-line" title={displayPath(terminal.workingDirectory) ?? undefined}><bdo dir="ltr">{workingDirectoryLine(terminal)}</bdo></span>}
    </>;
    const select = () => props.onSelectTerminal(item.id, terminal.id);
    const className = "ts-card" + (selected ? " selected" : "");
    // While a name is being edited the row is a plain div: a button must not contain the input.
    return renaming
      ? <div className={className} key={terminal.id} onClick={select} onContextMenu={openMenu}>{contents}</div>
      : <button className={className} type="button" key={terminal.id} aria-label={"Select terminal " + terminal.name} aria-pressed={selected} title={terminal.name} onClick={select} onContextMenu={openMenu}>{contents}</button>;
  };

  // The fold chevron carries the direct child count as a small badge.
  const foldToggle = (parentId: string, name: string, open: boolean, count: number) => <button
    className="ts-tree-toggle" type="button" aria-expanded={open}
    aria-label={`${open ? "Hide" : "Show"} sub-agents of ${name}`} title={`${count} sub-agent${count === 1 ? "" : "s"} - ${open ? "hide" : "show"}`}
    onClick={() => toggleFolded(parentId)}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6" /></svg>
    <i>{count}</i>
  </button>;

  // Elbow connector cells, one per depth level: a vertical line while an ancestor still has later siblings, then the
  // row's own corner (last child) or tee (more siblings below).
  const guideCells = (trail: boolean[], leaf: boolean) => trail.slice(-AGENT_TREE_MAX_INDENT).map((last, index, all) => {
    const own = index === all.length - 1;
    const kind = own ? (last ? "corner" : "tee") : last ? "none" : "line";
    return <i key={index} className="ts-guide" data-kind={kind} data-leaf={own && leaf ? "true" : undefined} aria-hidden="true" />;
  });

  const cwdTail = (directory: string | null | undefined) => {
    const full = displayPath(directory);
    if (!full) return null;
    const last = full.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
    return { full, tail: last ? "\u2026\\" + last : full };
  };

  // One row of the nested agent tree, drawn without a card: connector cells, then two lines. Line 1 is the fold chevron,
  // status dot and the name alone; line 2 is the state word (only when not running), the folder tail and memory / CPU.
  // A parent that is not in this group (closed, or living in another group) is a dimmed, non-selectable row.
  const renderTreeRow = (item: TerminalGroup, row: AgentTreeRow, trail: boolean[], childCount: number, memberIds: ReadonlySet<string>) => {
    const { terminal, depth, hasChildren, expanded } = row;
    const standIn = !memberIds.has(terminal.id);
    if (!standIn && depth === 0 && !hasChildren) return renderCard(item, terminal);
    const closed = standIn && !terminals.some((other) => other.id === terminal.id);
    const renaming = !standIn && renamingTerminalId === terminal.id;
    const selected = !standIn && terminal.id === activeTerminalId;
    const agentStatus = standIn ? null : agentDotStatus(terminal);
    const dotStatus = standIn ? "idle" : agentStatus ?? (terminal.exited ? "exited" : selected ? "running" : "idle");
    const stateWord = closed ? "closed" : standIn ? null : terminal.exited ? "exited" : agentStatus !== null && agentStatus !== "running" ? agentStatus : null;
    const cwd = standIn ? null : cwdTail(terminal.workingDirectory);
    const title = closed ? `${terminal.name} is closed; its sub-agents keep running` : terminal.name;
    const select = () => props.onSelectTerminal(item.id, terminal.id);
    const openMenu = openMenuFor(item, terminal);
    const contents = <>
      <span className="ts-tree-l1">
        <span className="ts-tree-gap" aria-hidden="true" />
        <span className="ts-dot" data-status={dotStatus} title={dotStatus === "running" ? "running" : undefined} aria-hidden="true" />
        {renaming
          ? <TerminalSidebarNameEditor name={terminal.name} onRename={(name) => props.onRenameTerminalName(terminal.id, name)} onDone={() => setRenamingTerminalId(null)} />
          : <TerminalSidebarName name={terminal.name} onEdit={() => setRenamingTerminalId(terminal.id)} />}
        {!standIn && <TerminalAttentionBadge sessionId={terminal.id} />}
      </span>
      {!renaming && <span className="ts-tree-l2">
        {stateWord && <span className="ts-tree-state">{stateWord}</span>}
        {cwd && <span className="ts-tree-cwd" title={cwd.full}><bdo dir="ltr">{cwd.tail}</bdo></span>}
        {!standIn && <TerminalResourceStat sessionId={terminal.id} />}
      </span>}
    </>;
    const body = standIn
      ? <div className="ts-tree-select" title={title}>{contents}</div>
      : renaming
        ? <div className="ts-tree-select" onClick={select} onContextMenu={openMenu}>{contents}</div>
        : <button className="ts-tree-select" type="button" aria-label={"Select terminal " + terminal.name} data-agent-status={agentStatus ?? undefined} aria-pressed={selected} title={terminal.name} onClick={select} onContextMenu={openMenu}>{contents}</button>;
    return <div key={standIn ? "parent-" + terminal.id : terminal.id} className={"ts-tree-row" + (selected ? " selected" : "")} data-exited={terminal.exited && !standIn ? "true" : undefined} data-closed={closed ? "true" : undefined} data-away={standIn && !closed ? "true" : undefined}>
      {depth > 0 && guideCells(trail, !hasChildren)}
      <div className="ts-tree-body" data-stem={hasChildren && expanded ? "true" : undefined}>
        {body}
        {hasChildren && foldToggle(terminal.id, terminal.name, expanded, childCount)}
      </div>
    </div>;
  };

  return <div className="ts-body">
    <div className="ts-group-head">
      <span className="ts-label">Group</span>
      <button className="ts-help" type="button" aria-label="Agents help" title="Agents help" onClick={() => setHelpOpen(true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
      </button>
      <span className="ts-counts">
        <span>{`${terminalGroups.length} groups · ${totalTerminals} terminals`}</span>
        <TerminalResourceSummary groups={terminalGroups} activeGroupId={group?.id} />
      </span>
    </div>
    {helpOpen && <AgentsHelpDialog onClose={closeHelp} />}
    <PointerMenu target={terminalMenu} onClose={closeTerminalMenu} />
    <div className="ts-groups">
      {terminalGroups.map((item) => {
        const active = item.id === group?.id;
        const members = terminalsOf(item);
        const treeInput = withParentStandIns(members, terminals);
        const memberIds = new Set(members.map((terminal) => terminal.id));
        const rows = agentTreeRows(treeInput, foldedAgentParents);
        const guides = agentTreeGuides(rows);
        return <section className="ts-group" key={item.id} aria-label={`Terminal group ${item.name}`} data-active={active ? "true" : undefined}>
          <div className="ts-group-row">
            {renamingGroupId === item.id
              ? <form className="ts-selector ts-selector-editing" aria-label={`Rename terminal group ${item.name}`} onSubmit={(event) => { event.preventDefault(); saveGroupName(item); }}>
                <input ref={groupInputRef} aria-label={`New name for terminal group ${item.name}`} autoComplete="off" maxLength={60} value={groupDraft} onChange={(event) => setGroupDraft(event.currentTarget.value)} onBlur={() => saveGroupName(item)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setRenamingGroupId(null); } }} />
              </form>
              : <button className="ts-selector" type="button" aria-label={`Switch to group ${item.name}`} aria-pressed={active} title={item.name} onClick={() => props.onSelectTerminalGroup(item.id)}>
                <svg className="ts-selector-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 3 7.5 12 12l9-4.5z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></svg>
                <span className="ts-selector-name">{item.name}</span>
                <span className="ts-selector-count">{members.length}</span>
              </button>}
            <ActionMenu label={`${item.name} group actions`} title="Group actions" className="ts-group-more" items={groupMenuItems(item, active)}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
            </ActionMenu>
          </div>
          <div className="ts-cards">{rows.map((row, index) => renderTreeRow(item, row, guides[index], treeInput.filter((other) => other.parentId === row.terminal.id).length, memberIds))}</div>
        </section>;
      })}
      {terminalGroups.length === 0 && <div className="ts-empty">No terminal groups</div>}
    </div>
  </div>;
}
