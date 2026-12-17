import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "../../styles/typography.css";
import "../../styles/app.css";
import "../../styles/themes.css";
import { railInitialsOf } from "../app-panel/appIcons";
import { readAppSettings } from "../settings/appSettings";
import { APPROVAL_ARM_DELAY_MS, approvalArmed } from "./approvalArm";
import "./bridge-approval.css";

export type ApprovalRequest = { id: string; kind: "exe" | "web"; name: string; target: string; args: string[]; client: string; expires_at_ms: number };

/** Section of the panel that holds the user's own apps (see AppPanelDock). */
const OWN_SECTION = "Apps › Your apps";

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The whole content of the separate "bridge-approval" window: one request, Add or Cancel. */
export function BridgeApprovalWindow() {
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [shown, setShown] = useState<{ id: string; at: number } | null>(null);
  const requestId = request?.id ?? null;
  // A show time recorded for an earlier request never counts for the one on screen now.
  const shownAt = shown !== null && shown.id === requestId ? shown.at : null;

  const refresh = useCallback(() => {
    invoke<ApprovalRequest | null>("bridge_approval_current")
      .then((current) => { setRequest(current); setPending(false); })
      .catch(() => setRequest(null))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    refresh();
    const unlisten = listen("bridge-approval-changed", refresh);
    return () => { void unlisten.then((off) => off()); };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  // Every new request starts disarmed: Add only works after the request has been on screen for a moment.
  useEffect(() => {
    if (requestId === null) { setShown(null); return; }
    setShown({ id: requestId, at: Date.now() });
    const timer = window.setTimeout(() => setNow(Date.now()), APPROVAL_ARM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [requestId]);

  const resolve = useCallback((approved: boolean) => {
    if (!request || pending) return;
    if (approved && !approvalArmed(shownAt, Date.now())) return;
    setPending(true);
    invoke("bridge_approval_resolve", { id: request.id, approved }).catch(() => setPending(false));
  }, [request, pending, shownAt]);

  // Only Escape (cancel) has a shortcut. Approving needs a click on Add, never a key press.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); resolve(false); }
      else if (event.key === "Enter") event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [resolve]);

  const theme = readAppSettings().theme;

  return (
    <div className="app-shell bridge-approval-root" data-theme={theme}>
      {!request ? (
        loaded && <p className="bridge-approval-empty">No pending request.</p>
      ) : (
        <div className="bridge-approval" role="dialog" aria-labelledby="bridge-approval-title">
          <div className="bridge-approval-heading">
            <div className="bridge-approval-title-row">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" /></svg>
              <h2 id="bridge-approval-title">Add this app?</h2>
            </div>
            <p>Requested by {request.client} · via yerminal-apps MCP</p>
          </div>
          <div className="bridge-approval-app">
            <div className="bridge-approval-app-name">
              <span className="bridge-approval-mark" aria-hidden="true">{railInitialsOf(request.name)}</span>
              <span className="bridge-approval-name" title={request.name}>{request.name}</span>
            </div>
            <span className="bridge-approval-type">{request.kind === "web" ? "Web app" : "Program (.exe)"}</span>
          </div>
          <div className="bridge-approval-rows">
            <div className="bridge-approval-row"><span>{request.kind === "web" ? "URL" : "Full path"}</span><span className="bridge-approval-value" data-wrap="true">{request.target}</span></div>
            {request.kind === "exe" && (
              <div className="bridge-approval-row"><span>Arguments</span><span className="bridge-approval-value" data-muted={request.args.length === 0 ? "true" : undefined} data-wrap="true">{request.args.length > 0 ? request.args.join(" ") : "none"}</span></div>
            )}
            <div className="bridge-approval-row"><span>Will be added to</span><span className="bridge-approval-value">{OWN_SECTION}</span></div>
          </div>
          <p className="bridge-approval-note">Yerminal never runs the app during approval.</p>
          <div className="bridge-approval-actions">
            <span className="bridge-approval-expiry">Request expires in {formatCountdown(request.expires_at_ms - now)}</span>
            <div className="bridge-approval-buttons">
              <button className="bridge-approval-cancel" type="button" disabled={pending} onClick={() => resolve(false)}><span>Cancel</span><kbd>Esc</kbd></button>
              <button className="bridge-approval-add" type="button" disabled={pending || !approvalArmed(shownAt, now)} onClick={() => resolve(true)}><span>Add</span></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
