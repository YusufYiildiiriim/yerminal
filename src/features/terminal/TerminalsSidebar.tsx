import { displayPath } from "./displayPath";
import { useCallback, useEffect, useRef, useState } from "react";
import { terminalMenuItems } from "./terminalLayoutTree";
import type { TerminalGroup } from "./terminalWorkspaceActions";
import type { TerminalSession, TerminalWorkspace } from "./terminalTypes";
import { TerminalSidebarName, TerminalSidebarNameEditor } from "./TerminalSidebarName";
import { TerminalResourceStat } from "./TerminalResourceStat";
import { agentDotStatus, orderWithChildren } from "../agents/agentTerminals";
import { TerminalAttentionBadge } from "./TerminalAttentionBadge";
import { TerminalResourceSummary } from "./TerminalResourceSummary";
import { useTerminalResourcePoll } from "./useTerminalResourcePoll";
import { ActionMenu, type ActionMenuItem } from "../workspace/ActionMenu";
import { PointerMenu, type PointerMenuTarget } from "../workspace/PointerMenu";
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

  const renderCard = (item: TerminalGroup, terminal: TerminalSession) => {
    const renaming = renamingTerminalId === terminal.id;
    const selected = terminal.id === activeTerminalId;
    const agentStatus = agentDotStatus(terminal);
    const openMenu = (event: { preventDefault: () => void; clientX: number; clientY: number }) => {
      event.preventDefault();
      setTerminalMenu({ x: event.clientX, y: event.clientY, label: `${terminal.name} actions`, items: terminalMenuItems(terminalGroups.filter((other) => other.id !== item.id), { onRename: () => props.onRenameTerminal(item.id, terminal), onMove: (groupId) => props.onMoveTerminal(terminal.id, groupId), onClose: () => props.onCloseTerminal(terminal.id) }) });
    };
    const contents = <>
      <span className="ts-card-head">
        <span className="ts-dot" data-status={agentStatus ?? (terminal.exited ? "exited" : selected ? "running" : "idle")} aria-hidden="true" />
        {renaming
          ? <TerminalSidebarNameEditor name={terminal.name} onRename={(name) => props.onRenameTerminalName(terminal.id, name)} onDone={() => setRenamingTerminalId(null)} />
          : <TerminalSidebarName name={terminal.name} onEdit={() => setRenamingTerminalId(terminal.id)} />}
        {agentStatus !== null && <span className="ts-agent-status">{agentStatus}</span>}
        <TerminalAttentionBadge sessionId={terminal.id} />
        {!renaming && <TerminalResourceStat sessionId={terminal.id} />}
      </span>
      {!renaming && <span className="ts-card-line" title={displayPath(terminal.workingDirectory) ?? undefined}><bdo dir="ltr">{workingDirectoryLine(terminal)}</bdo></span>}
    </>;
    const className = "ts-card" + (selected ? " selected" : "") + (terminal.parentId !== undefined ? " ts-card-agent" : "");
    // While a name is being edited the card is a plain div: a button must not contain the input.
    if (renaming) return <div className={className} key={terminal.id} onClick={() => props.onSelectTerminal(item.id, terminal.id)} onContextMenu={openMenu}>{contents}</div>;
    return <button className={className} type="button" key={terminal.id} aria-label={"Select terminal " + terminal.name} data-agent-status={agentStatus ?? undefined} aria-pressed={selected} title={terminal.name} onClick={() => props.onSelectTerminal(item.id, terminal.id)} onContextMenu={openMenu}>{contents}</button>;
  };

  return <div className="ts-body">
    <div className="ts-group-head">
      <span className="ts-label">Group</span>
      <span className="ts-counts">
        <span>{`${terminalGroups.length} groups · ${totalTerminals} terminals`}</span>
        <TerminalResourceSummary groups={terminalGroups} activeGroupId={group?.id} />
      </span>
    </div>
    <PointerMenu target={terminalMenu} onClose={closeTerminalMenu} />
    <div className="ts-groups">
      {terminalGroups.map((item) => {
        const active = item.id === group?.id;
        const members = orderWithChildren(terminalsOf(item));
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
          <div className="ts-cards">{members.map((terminal) => renderCard(item, terminal))}</div>
        </section>;
      })}
      {terminalGroups.length === 0 && <div className="ts-empty">No terminal groups</div>}
    </div>
  </div>;
}
