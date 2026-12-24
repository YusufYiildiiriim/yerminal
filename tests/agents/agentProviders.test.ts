import { describe, expect, it } from "vitest";
import { LEVELS, commandLine, groupProviders, type AgentProfileDetail } from "../../src/features/agents/agentProviders";

const empty = { ask: [], edits: [], auto: [], full: [] };
function profile(id: string, name: string, command: string, args: string[], extra: Partial<AgentProfileDetail> = {}): AgentProfileDetail {
  return { id, name, command, args, maxPermission: "edits", permissionArgs: empty, supported: ["ask", "edits"], canMain: true, canSub: true, configPath: "agents.toml", ...extra };
}
const claudePerms = { ask: ["--permission-mode", "plan"], edits: ["--permission-mode", "acceptEdits"], auto: ["--permission-mode", "auto"], full: [] };

function sample(): AgentProfileDetail[] {
  return [
    profile("claude", "Claude Code", "claude", [], { models: ["opus", "sonnet", "haiku"], modelFlag: "--model", permissionArgs: claudePerms, levelNotes: { ask: "plan only" } }),
    profile("claude-fable", "Claude Code Fable", "claude", ["--model", "fable"]),
    profile("claude-opus", "Claude Code Opus", "claude", ["--model=opus"]),
    profile("codex", "Codex CLI", "codex", [], { permissionArgs: { ask: ["-s", "read-only"], edits: [], auto: [], full: [] } }),
    profile("codex-luna", "Codex gpt-6-luna", "codex", ["-m", "gpt-6-luna"]),
    profile("agy-neon", "Antigravity Gemini 4 Neon Medium", "agy", ["--model", "gemini-4-neon-medium", "-i"]),
    profile("agy-neon-high", "Antigravity Gemini 4 Neon High", "agy", ["--model", "gemini-4-neon-high", "-i"]),
    profile("antigravity", "Antigravity CLI", "agy", [], { permissionArgs: { ask: ["--ask"], edits: [], auto: [], full: [] } }),
  ];
}

describe("agent provider grouping", () => {
  it("lists each provider once, in first-seen order, named after the base profile", () => {
    const groups = groupProviders(sample());
    expect(groups.map((group) => group.name)).toEqual(["Claude Code", "Codex CLI", "Antigravity CLI"]);
  });

  it("merges variant and listed models without duplicates", () => {
    const groups = groupProviders(sample());
    expect(groups[0].entries.map((entry) => entry.label)).toEqual(["default", "fable", "opus", "sonnet", "haiku"]);
    expect(groups[1].entries.map((entry) => entry.label)).toEqual(["default", "gpt-6-luna"]);
    expect(groups[2].entries.map((entry) => entry.label)).toEqual(["default", "gemini-4-neon-medium", "gemini-4-neon-high"]);
  });

  it("builds commands from the base with the variant's flag and drops trailing variant args", () => {
    const [claude, codex, agy] = groupProviders(sample());
    const find = (group: typeof claude, label: string) => group.entries.find((entry) => entry.label === label)!;
    expect(commandLine(find(claude, "default"), "ask")).toBe("claude --permission-mode plan");
    expect(commandLine(find(claude, "sonnet"), "edits")).toBe("claude --model sonnet --permission-mode acceptEdits");
    expect(commandLine(find(codex, "gpt-6-luna"), "ask")).toBe("codex -m gpt-6-luna -s read-only");
    expect(commandLine(find(agy, "gemini-4-neon-medium"), "ask")).toBe("agy --model gemini-4-neon-medium --ask");
  });

  it("shows auto between edits and full, with its own flags", () => {
    expect(LEVELS).toEqual(["ask", "edits", "auto", "full"]);
    const [claude] = groupProviders(sample());
    expect(commandLine(claude.entries[0], "auto")).toBe("claude --permission-mode auto");
  });

  it("puts model args right after the command, only when a model is chosen", () => {
    const names = Array.from({ length: 51 }, (_, i) => `made-up/model-${i}`);
    const [group] = groupProviders([
      profile("tool", "Tool", "tool", [], { models: names, modelFlag: "--model", modelArgs: ["mini"] }),
    ]);
    expect(group.entries).toHaveLength(52);
    expect(commandLine(group.entries[0], "ask")).toBe("tool");
    expect(commandLine(group.entries[51], "ask")).toBe("tool mini --model made-up/model-50");
  });

  it("takes permissions and notes from the base", () => {
    const [claude] = groupProviders(sample());
    const fable = claude.entries.find((entry) => entry.label === "fable")!;
    expect(fable.owner.id).toBe("claude");
    expect(fable.owner.levelNotes?.ask).toBe("plan only");
  });

  it("handles a group where every profile has a model", () => {
    const [group] = groupProviders([
      profile("a", "Agy One", "agy", ["--model", "one", "-i"], { permissionArgs: { ask: ["--ask"], edits: [], auto: [], full: [] }, maxPermission: "ask", supported: ["ask"] }),
      profile("b", "Agy Two", "agy", ["--model", "two", "-i"]),
    ]);
    expect(group.name).toBe("Agy One");
    expect(group.maxPermission).toBe("ask");
    expect(group.entries.map((entry) => entry.label)).toEqual(["one", "two"]);
    expect(group.entries[0].owner.supported).toEqual(["ask"]);
    expect(commandLine(group.entries[0], "ask")).toBe("agy --model one --ask");
    expect(commandLine(group.entries[1], "ask")).toBe("agy --model two");
  });

  it("keeps an extra model-less profile as its own row with its own command", () => {
    const [group] = groupProviders([
      profile("codex", "Codex CLI", "codex", []),
      profile("codex-ci", "Codex CI", "codex", ["exec"], { permissionArgs: { ask: ["--ro"], edits: [], auto: [], full: [] } }),
    ]);
    expect(group.entries.map((entry) => entry.label)).toEqual(["default", "Codex CI"]);
    expect(commandLine(group.entries[1], "ask")).toBe("codex exec --ro");
  });
});
