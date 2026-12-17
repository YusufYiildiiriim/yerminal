import type { Item, Round } from "./designTypes";
import { describe } from "./designTypes";

/** Pending requests (editable, removable) and the rounds already saved with what the agent did. */
export function DesignList({ items, rounds, canSend, busy, onEdit, onRemove, onSend, onApprove, onNewRound }: {
  items: Item[];
  rounds: Round[];
  canSend: boolean;
  busy: boolean;
  onEdit: (item: Item) => void;
  onRemove: (id: string) => void;
  onSend: () => void;
  onApprove: (n: number) => void;
  onNewRound: () => void;
}) {
  const last = rounds.length > 0 ? rounds[rounds.length - 1] : null;
  const showRound = last !== null && last.status !== "approved";
  return (
    <div className="design-list" aria-label="Design requests">
      {items.length === 0 && !showRound && <p className="design-empty">Pick a tool and mark something on the frame.</p>}
      {items.length > 0 && (
        <ol className="design-items" aria-label="Pending requests">
          {items.map((item, index) => (
            <li key={item.id}>
              <span className="design-num">{index + 1}</span>
              <span className="design-text">{describe(item)}{item.comment ? ` - ${item.comment}` : ""}</span>
              <button type="button" className="design-link" onClick={() => onEdit(item)}>Edit</button>
              <button type="button" className="design-link" aria-label={`Remove request ${index + 1}`} onClick={() => onRemove(item.id)}>Remove</button>
            </li>
          ))}
        </ol>
      )}
      {items.length > 0 && (
        <button type="button" className="app-panel-name-button design-send" disabled={!canSend || busy} onClick={onSend}>Send to agent</button>
      )}
      {showRound && last && (
        <section className="design-round" aria-label={`Round ${last.n}`}>
          <h3>Round #{last.n} <span data-status={last.status}>{last.status}</span></h3>
          <ul className="design-items">
            {last.items.map((item) => (
              <li key={item.id} data-done={item.status === "done" ? "true" : "false"}>
                <span className="design-num" aria-hidden="true">{item.status === "done" ? "\u2713" : "\u2022"}</span>
                <span className="design-text">{describe(item)}{item.status === "done" ? " (done)" : ""}</span>
              </li>
            ))}
          </ul>
          {last.note && <p className="design-note">{last.note}</p>}
          {last.status === "resolved" && (
            <div className="design-row design-actions">
              <button type="button" className="app-panel-name-button" onClick={() => onApprove(last.n)}>Approve</button>
              <button type="button" className="app-panel-name-button" onClick={onNewRound}>New round</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
