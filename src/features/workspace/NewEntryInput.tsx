import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "./new-entry-input.css";

// Characters Windows forbids in file names (the separators are checked separately for a clearer message).
const RESERVED_CHARACTERS = /[<>:"|?*\u0000-\u001f]/;
// Windows device names are reserved with or without an extension (nul.txt), so only the stem before the first dot counts.
const RESERVED_DEVICE_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;

/** Returns the inline error for a new file or folder name, or null when the name can be created. */
export function validateEntryName(rawName: string, existingNames: readonly string[]): string | null {
  const name = rawName.trim();
  if (!name) return "Enter a name.";
  if (name.includes("/") || name.includes("\\")) return "Names cannot contain / or \\.";
  if (RESERVED_CHARACTERS.test(name)) return "Names cannot contain < > : \" | ? *.";
  if (name === "." || name === ".." || RESERVED_DEVICE_NAME.test(name)) return "That name is reserved.";
  if (name.endsWith(".") || name.endsWith(" ")) return "Names cannot end with a dot or space.";
  const lower = name.toLowerCase();
  if (existingNames.some((existing) => existing.toLowerCase() === lower)) return "A file or folder with this name already exists.";
  return null;
}

type NewEntryInputProps = {
  kind: "file" | "folder";
  /** Folder the new entry is created in; shown in the label. */
  parentLabel: string;
  x: number;
  y: number;
  existingNames: readonly string[];
  onSubmit: (name: string) => void;
  onCancel: () => void;
};

// Small inline name field opened from the Explorer context menu. Enter confirms, Escape or an outside click cancels,
// and an invalid name keeps the field open with an inline message.
export function NewEntryInput({ kind, parentLabel, x, y, existingNames, onSubmit, onCancel }: NewEntryInputProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const label = kind === "file" ? "New file" : "New folder";

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - box.offsetWidth - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - box.offsetHeight - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    inputRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (event.target instanceof Node && boxRef.current?.contains(event.target)) return;
      onCancel();
    };
    window.addEventListener("mousedown", onPointerDown, true);
    // Page or tree scrolls cancel; the field's own input scrolling sideways while typing must not.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && boxRef.current?.contains(event.target)) return;
      onCancel();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onCancel]);

  const submit = () => {
    const problem = validateEntryName(value, existingNames);
    if (problem) {
      setError(problem);
      return;
    }
    onSubmit(value.trim());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };

  const host = document.querySelector<HTMLElement>(".app-shell") ?? document.body;
  return createPortal(
    <div className="new-entry-input" ref={boxRef} style={{ left: position.left, top: position.top }}>
      <label className="new-entry-input-label" htmlFor="new-entry-input-field">{label} in <span title={parentLabel}>{parentLabel}</span></label>
      <input
        id="new-entry-input-field"
        ref={inputRef}
        type="text"
        value={value}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "new-entry-input-error" : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setValue(event.target.value);
          if (error) setError(validateEntryName(event.target.value, existingNames));
        }}
        onKeyDown={onKeyDown}
      />
      {error && <p className="new-entry-input-error" id="new-entry-input-error" role="alert">{error}</p>}
    </div>,
    host,
  );
}
