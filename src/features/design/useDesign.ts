import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DesignSession, Highlight, Item, Rect01, Round, Submitted, Target } from "./designTypes";

interface OpenPayload { project: string; target?: { app_id?: string } | { url?: string } | null }
interface ChangedPayload { project: string; n: number; status: string }
interface HighlightPayload extends Highlight { project: string }

/** Which user message a notify outcome deserves (a round is saved either way). */
export function notifyMessage(n: number, submitted: Submitted["notify"]): string {
  if (submitted.notified) return `Round #${n} sent to the agent.`;
  if (submitted.reason === "no_session") return `Round #${n} saved. No agent session is open for this project yet.`;
  return `Round #${n} saved. The agent will see it the next time it asks.`;
}

/**
 * State of the design layer: whether it is open, the project the agent opened it for, the rounds of
 * that project, the item the agent asked to show, and sending a round. Everything comes from the
 * `design_*` commands and the `design-*` events of the core.
 */
export function useDesign() {
  const [active, setActive] = useState(false);
  const [project, setProject] = useState<string | null>(null);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The app the agent asked to design (an app id), or a url the page cannot open by itself. */
  const [target, setTarget] = useState<{ appId?: string; url?: string } | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const projectRef = useRef<string | null>(null);
  projectRef.current = project;

  const refresh = useCallback(async (root: string | null) => {
    if (!root || !isTauri()) { setRounds([]); return; }
    try { setRounds(await invoke<Round[]>("design_rounds", { project: root })); } catch { /* keeps the list shown */ }
  }, []);

  const open = useCallback(async () => {
    setActive(true);
    setMessage(null);
    if (!isTauri()) return;
    let root = projectRef.current;
    if (!root) {
      try { root = (await invoke<DesignSession | null>("design_session_current"))?.root ?? null; } catch { root = null; }
      setProject(root);
    }
    await refresh(root);
  }, [refresh]);

  // A highlight from the agent fades by itself.
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 8000);
    return () => clearTimeout(timer);
  }, [highlight]);

  const close = useCallback(() => { setActive(false); setHighlight(null); }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const stops: (() => void)[] = [];
    const on = <T,>(name: string, handler: (payload: T) => void) => {
      listen<T>(name, (event) => { if (!cancelled && event.payload) handler(event.payload); })
        .then((stop) => { if (cancelled) stop(); else stops.push(stop); })
        .catch(() => undefined);
    };
    on<OpenPayload>("design-open", (payload) => {
      setProject(payload.project);
      projectRef.current = payload.project;
      const goal = payload.target ?? null;
      if (goal && "app_id" in goal && goal.app_id) setTarget({ appId: goal.app_id });
      else if (goal && "url" in goal && goal.url) setTarget({ url: goal.url });
      setFocusTick((tick) => tick + 1);
      setActive(true);
      setMessage(null);
      void refresh(payload.project);
    });
    on<ChangedPayload>("design-round-changed", (payload) => {
      if (payload.project === projectRef.current) void refresh(payload.project);
    });
    on<HighlightPayload>("design-highlight", (payload) => {
      if (payload.project !== projectRef.current) return;
      setHighlight({ el: payload.el, area: payload.area, label: payload.label });
      // Only the element was named: its box comes from the UI index (the last scan measured it).
      if (payload.el && !payload.area) {
        invoke<Rect01 | null>("design_element_box", { project: payload.project, el: payload.el })
          .then((area) => { if (area && !cancelled) setHighlight((now) => (now?.el === payload.el ? { ...now, area } : now)); })
          .catch(() => undefined);
      }
    });
    return () => { cancelled = true; stops.forEach((stop) => stop()); };
  }, [refresh]);

  /** Saves the round, then the core tells the agent; the outcome is a calm message, never an error for a missing session. */
  const send = useCallback(async (target: Target, items: Item[]): Promise<boolean> => {
    const root = projectRef.current;
    if (!root) { setMessage("No project yet: the agent opens design mode for a project first."); return false; }
    try {
      const result = await invoke<Submitted>("design_submit_round", { project: root, target, items, includeImage: false, image: null });
      setMessage(notifyMessage(result.round.n, result.notify));
      await refresh(root);
      return true;
    } catch (error) {
      setMessage(String(error));
      return false;
    }
  }, [refresh]);

  const approve = useCallback(async (n: number) => {
    const root = projectRef.current;
    if (!root) return;
    try { await invoke("design_round_approve", { project: root, n }); setMessage(`Round #${n} approved.`); await refresh(root); }
    catch (error) { setMessage(String(error)); }
  }, [refresh]);

  return { active, project, rounds, highlight, message, target, focusTick, setTarget, setMessage, setHighlight, open, close, send, approve };
}
