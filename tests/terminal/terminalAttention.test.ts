import { afterEach, describe, expect, it } from "vitest";
import { attentionSettingsOf, attentionToast, findTerminalOwner, isTerminalInView, shouldNotifyAttention, type AttentionNotice, type AttentionView } from "../../src/features/terminal/terminalAttention";
import { clearTerminalAttention, markTerminalAttention, resetTerminalAttention, retainTerminalAttention, terminalAttentionIds } from "../../src/features/terminal/terminalAttentionStore";
import type { TerminalWorkspace } from "../../src/features/terminal/terminalTypes";

const view: AttentionView = { windowFocused: true, pageVisible: true, mainView: "terminals", visibleTerminalIds: ["a", "b"], focusedTerminalId: null };
const signal: AttentionNotice = { sessionId: "a", source: "signal", title: "Claude Code", body: "Waiting for approval" };
const idle: AttentionNotice = { sessionId: "a", source: "idle", title: null, body: null };
const on = { enabled: true, detectIdle: true };

describe("terminal attention: seen rule", () => {
  it("counts a terminal as seen only when the window is focused, the page visible and the terminal shown", () => {
    expect(isTerminalInView("a", view)).toBe(true);
    expect(isTerminalInView("c", view)).toBe(false);
    expect(isTerminalInView("a", { ...view, windowFocused: false })).toBe(false);
    expect(isTerminalInView("a", { ...view, pageVisible: false })).toBe(false);
    expect(isTerminalInView("a", { ...view, mainView: "code" })).toBe(false);
  });

  it("treats the other panes as hidden while one terminal is in focus mode", () => {
    expect(isTerminalInView("a", { ...view, focusedTerminalId: "b" })).toBe(false);
    expect(isTerminalInView("b", { ...view, focusedTerminalId: "b" })).toBe(true);
  });
});

describe("terminal attention: decision", () => {
  it("notifies for a terminal the user is not looking at", () => {
    expect(shouldNotifyAttention(signal, { ...view, windowFocused: false }, on)).toBe(true);
    expect(shouldNotifyAttention({ ...signal, sessionId: "c" }, view, on)).toBe(true);
  });

  it("stays quiet while the user is looking at that terminal", () => {
    expect(shouldNotifyAttention(signal, view, on)).toBe(false);
  });

  it("follows the two settings", () => {
    const hidden = { ...view, windowFocused: false };
    expect(shouldNotifyAttention(signal, hidden, { enabled: false, detectIdle: true })).toBe(false);
    expect(shouldNotifyAttention(idle, hidden, { enabled: true, detectIdle: false })).toBe(false);
    expect(shouldNotifyAttention(signal, hidden, { enabled: true, detectIdle: false })).toBe(true);
  });

  it("reads both settings as on unless they are turned off", () => {
    expect(attentionSettingsOf({})).toEqual({ enabled: true, detectIdle: true });
    expect(attentionSettingsOf({ terminalAgentNotifications: false })).toEqual({ enabled: false, detectIdle: false });
    expect(attentionSettingsOf({ terminalDetectIdleAgents: false })).toEqual({ enabled: true, detectIdle: false });
  });
});

describe("terminal attention: toast text", () => {
  it("names the terminal and carries the agent's message", () => {
    expect(attentionToast(signal, "api")).toEqual({ title: "api needs attention", body: "Claude Code: Waiting for approval" });
    expect(attentionToast({ ...signal, title: null }, "api").body).toBe("Waiting for approval");
    expect(attentionToast({ ...signal, body: null }, "api").body).toBe("Claude Code");
  });

  it("explains an idle guess", () => {
    expect(attentionToast(idle, "api")).toEqual({ title: "api needs attention", body: "Output stopped. It may be waiting for your input." });
  });
});

describe("terminal attention: owner lookup", () => {
  const workspace = (id: string, groups: { id: string; terminalIds: string[] }[]) => ({ id, groups, terminalIds: groups.flatMap((group) => group.terminalIds) }) as unknown as TerminalWorkspace;

  it("finds the workspace and group that hold a terminal", () => {
    const workspaces = [workspace("w1", [{ id: "g1", terminalIds: ["a"] }]), workspace("w2", [{ id: "g2", terminalIds: ["b"] }, { id: "g3", terminalIds: ["c"] }])];
    expect(findTerminalOwner(workspaces, "c")).toEqual({ workspaceId: "w2", groupId: "g3" });
    expect(findTerminalOwner(workspaces, "x")).toBeNull();
  });
});

describe("terminal attention: badges", () => {
  afterEach(resetTerminalAttention);

  it("adds, clears and drops closed terminals", () => {
    markTerminalAttention("a");
    markTerminalAttention("b");
    markTerminalAttention("a");
    expect([...terminalAttentionIds()].sort()).toEqual(["a", "b"]);
    clearTerminalAttention("a");
    expect([...terminalAttentionIds()]).toEqual(["b"]);
    retainTerminalAttention(["a"]);
    expect(terminalAttentionIds().size).toBe(0);
  });
});
