import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { MAX_SKILL_KB, useDesignSkill } from "./useDesignSkill";

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/** The "Skill" button of the design top bar and its popover: attach, replace or remove the UI design skill. */
export function DesignSkillPanel({ project, setupShown }: { project: string | null; setupShown: boolean }) {
  const { skill, error, busy, set, clear, setError } = useDesignSkill(project);
  const [shown, setShown] = useState(false);
  const [changing, setChanging] = useState(false);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);

  // The popover scrolls only when it is taller than the room between the header and the pane's bottom edge.
  useLayoutEffect(() => {
    const box = popover.current;
    const pane = box?.closest(".design-pane");
    if (!shown || !box || !pane) return;
    const fit = () => { box.style.maxHeight = `${Math.max(0, pane.getBoundingClientRect().bottom - box.getBoundingClientRect().top - 8)}px`; };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    if (root.current?.parentElement) observer.observe(root.current.parentElement);
    return () => observer.disconnect();
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    const onOutside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setShown(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); setShown(false); } };
    document.addEventListener("pointerdown", onOutside);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onOutside); window.removeEventListener("keydown", onKey); };
  }, [shown]);

  const done = () => { setChanging(false); setName(""); setText(""); };

  const pickFile = async () => {
    const selection = await open({ multiple: false, directory: false, title: "Pick a design skill", filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (typeof selection !== "string") return;
    if (await set({ name: baseName(selection).replace(/\.md$/i, ""), path: selection })) done();
  };

  const savePasted = async () => {
    if (!name.trim() || !text.trim()) return setError("Give the skill a name and some text.");
    if (await set({ name: name.trim(), text })) done();
  };

  const editing = !skill || changing;
  return (
    <div className="design-skill" ref={root}>
      <button type="button" className="design-tool" aria-haspopup="dialog" aria-expanded={shown} aria-pressed={skill ? true : undefined} onClick={() => setShown((on) => !on)} title="Attach a UI design skill the agent follows for redesigns">
        {skill ? `Skill: ${skill.name}` : "Skill"}
      </button>
      {shown && (
        <div ref={popover} className="design-drawer design-skill-popover" role="dialog" aria-label="Design skill">
          {!project && (
            <p className="design-message" role="status">
              {setupShown
                ? 'No project yet. Copy the prompt from the "Design with AI" box below and paste it to your agent so it opens this project in design mode. Then add a .md file here.'
                : "No project yet. Ask your agent to open this project in design mode. Then add a .md file here."}
            </p>
          )}
          {skill && !changing && (
            <>
              <p className="design-note">Attached: <strong>{skill.name}</strong>{skill.path ? ` (${skill.path})` : " (pasted text)"}</p>
              <div className="design-row design-actions">
                <button type="button" className="app-panel-name-button" disabled={busy} onClick={() => setChanging(true)}>Replace</button>
                <button type="button" className="app-panel-name-button" disabled={busy} onClick={() => void clear()}>Remove</button>
              </div>
            </>
          )}
          {editing && project && (
            <div className="design-form">
              <button type="button" className="app-panel-name-button" disabled={busy} onClick={() => void pickFile()}>Pick a .md file</button>
              <label>Or paste text: name<input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
              <label>Skill text (up to {MAX_SKILL_KB} KB)<textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} /></label>
              <div className="design-row design-actions">
                <button type="button" className="app-panel-name-button" disabled={busy} onClick={() => void savePasted()}>Attach</button>
                {changing && <button type="button" className="app-panel-name-button" onClick={done}>Cancel</button>}
              </div>
            </div>
          )}
          {error && <p className="design-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
