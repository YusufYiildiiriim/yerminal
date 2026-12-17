import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

/** A UI design skill: a name plus a file path or pasted text (the core caps it at 64 KB). */
export interface DesignSkill { name: string; path?: string; text?: string }

export const MAX_SKILL_KB = 64;

const errorText = (error: unknown) => (typeof error === "string" ? error : error instanceof Error ? error.message : "The skill could not be saved.");

/** Loads, sets and clears the design skill of a design project through the `design_skill_*` commands. */
export function useDesignSkill(project: string | null) {
  const [skill, setSkillState] = useState<DesignSkill | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (!project || !isTauri()) { setSkillState(null); return; }
    let live = true;
    invoke<DesignSkill | null>("design_skill_get", { project })
      .then((got) => { if (live) setSkillState(got); })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [project]);

  const set = useCallback(async (next: DesignSkill): Promise<boolean> => {
    if (!project || !isTauri()) { setError("Open design mode for a project first."); return false; }
    setBusy(true);
    try {
      setSkillState(await invoke<DesignSkill>("design_skill_set", { project, skill: next }));
      setError(null);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally { setBusy(false); }
  }, [project]);

  const clear = useCallback(async () => {
    if (!project || !isTauri()) return;
    setBusy(true);
    try { await invoke("design_skill_clear", { project }); setSkillState(null); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }, [project]);

  return { skill, error, busy, set, clear, setError };
}
