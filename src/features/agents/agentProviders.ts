export type Level = "ask" | "edits" | "auto" | "full";
/** Lowest first. */
export const LEVELS: Level[] = ["ask", "edits", "auto", "full"];

export type AgentProfileDetail = {
  id: string;
  name: string;
  command: string;
  args: string[];
  promptFlag?: string | null;
  models?: string[];
  modelFlag?: string | null;
  /** Arguments that go right after the command when a model is chosen (a subcommand). */
  modelArgs?: string[];
  levelNotes?: Partial<Record<Level, string>>;
  maxPermission: Level;
  permissionArgs: Record<Level, string[]>;
  supported: Level[];
  canMain: boolean;
  canSub: boolean;
  configPath: string;
};

/** One row of the model column. `owner` supplies permissions, notes and the launch command. */
export type ModelEntry = {
  key: string;
  label: string;
  model: string | null;
  flag: string | null;
  owner: AgentProfileDetail;
  /** Arguments placed before the model flag. */
  args: string[];
};

export type ProviderGroup = {
  key: string;
  name: string;
  maxPermission: Level;
  entries: ModelEntry[];
};

type ModelRead = { model: string; flag: string; before: string[] };

/** Finds `--model X`, `-m X`, `--model=X` or the profile's own model flag in the arguments. */
function readModel(profile: AgentProfileDetail): ModelRead | null {
  const flags = ["--model", "-m", ...(profile.modelFlag ? [profile.modelFlag] : [])];
  const args = profile.args;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    for (const flag of flags) {
      if (arg === flag && index + 1 < args.length) return { model: args[index + 1], flag, before: args.slice(0, index) };
      if (arg.startsWith(`${flag}=`)) return { model: arg.slice(flag.length + 1), flag, before: args.slice(0, index) };
    }
  }
  return null;
}

/** Groups profiles by command so each provider appears once with its models. */
export function groupProviders(profiles: AgentProfileDetail[]): ProviderGroup[] {
  const order: string[] = [];
  const byCommand = new Map<string, AgentProfileDetail[]>();
  for (const profile of profiles) {
    const list = byCommand.get(profile.command);
    if (list) list.push(profile);
    else { byCommand.set(profile.command, [profile]); order.push(profile.command); }
  }
  return order.map((command) => buildGroup(command, byCommand.get(command) ?? []));
}

function buildGroup(command: string, members: AgentProfileDetail[]): ProviderGroup {
  const reads = members.map((profile) => ({ profile, read: readModel(profile) }));
  const base = reads.find((item) => item.read === null)?.profile ?? null;
  const head = base ?? members[0];
  const entries: ModelEntry[] = [];
  const seen = new Set<string>();
  if (base) entries.push({ key: "default", label: "default", model: null, flag: null, owner: base, args: base.args });
  for (const { profile, read } of reads) {
    if (read === null) {
      if (profile !== base) entries.push({ key: `profile:${profile.id}`, label: profile.name, model: null, flag: null, owner: profile, args: profile.args });
      continue;
    }
    if (seen.has(read.model)) continue;
    seen.add(read.model);
    const owner = base ?? profile;
    entries.push({ key: `model:${read.model}`, label: read.model, model: read.model, flag: read.flag, owner, args: base ? base.args : read.before });
  }
  if (base) {
    for (const model of base.models ?? []) {
      if (seen.has(model)) continue;
      seen.add(model);
      entries.push({ key: `model:${model}`, label: model, model, flag: base.modelFlag ?? null, owner: base, args: base.args });
    }
  }
  return { key: command, name: head.name, maxPermission: head.maxPermission, entries };
}

/** Launch command for one model entry at one permission level. */
export function commandLine(entry: ModelEntry, level: Level): string {
  const modelArgs = entry.model === null ? [] : entry.owner.modelArgs ?? [];
  const parts = [entry.owner.command, ...modelArgs, ...entry.args];
  if (entry.model !== null && entry.flag) parts.push(entry.flag, entry.model);
  parts.push(...(entry.owner.permissionArgs[level] ?? []));
  return parts.join(" ");
}
