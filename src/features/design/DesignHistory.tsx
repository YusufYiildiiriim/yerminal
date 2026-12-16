import type { Item, Round } from "./designTypes";

export interface DesignHistoryProps {
  rounds: Round[];
}

function targetLabel(target: Round["target"]): string | null {
  if (!target) return null;
  return target.app_name || target.title || target.app_id || null;
}

function formatStamp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function itemSummary(item: Item): string | null {
  const parts: string[] = [];
  if (item.op === "text") {
    parts.push(`"${item.from}" → "${item.to}"`);
  }
  if (item.op === "behavior" && item.trigger) {
    parts.push(`When: ${item.trigger}`);
  }
  if (item.comment) {
    parts.push(item.comment);
  }
  return parts.length > 0 ? parts.join(" — ") : null;
}

/** Past design rounds shown newest-first inside the design drawer. */
export function DesignHistory({ rounds }: DesignHistoryProps) {
  if (rounds.length === 0) {
    return <p className="design-empty">No past rounds yet.</p>;
  }

  const ordered = [...rounds].sort((a, b) => b.n - a.n);

  return (
    <div className="design-history">
      {ordered.map((round) => {
        const target = targetLabel(round.target);
        const stamp = formatStamp(round.resolved_at ?? round.created_at);
        return (
          <article key={round.n} className="design-history-card" data-round={round.n}>
            <header className="design-history-head">
              <h4 className="design-history-title">Round #{round.n}</h4>
              <span className="design-history-status" data-status={round.status}>
                {round.status}
              </span>
            </header>

            {(target || stamp) && (
              <div className="design-history-meta">
                {target && <span className="design-history-target">{target}</span>}
                {stamp && <time className="design-history-time">{stamp}</time>}
              </div>
            )}

            {round.items.length > 0 && (
              <ul className="design-history-items">
                {round.items.map((item) => {
                  const done = item.status === "done";
                  const summary = itemSummary(item);
                  return (
                    <li
                      key={item.id}
                      className="design-history-item"
                      data-done={done ? "true" : undefined}
                    >
                      {done && (
                        <span className="design-history-check" aria-label="done">
                          ✓
                        </span>
                      )}
                      <span className="design-history-op">{item.op}</span>
                      {item.el && <span className="design-history-el">{item.el}</span>}
                      {summary && <span className="design-history-summary">{summary}</span>}
                    </li>
                  );
                })}
              </ul>
            )}

            {round.note && <p className="design-history-note">{round.note}</p>}
          </article>
        );
      })}
    </div>
  );
}

export default DesignHistory;
