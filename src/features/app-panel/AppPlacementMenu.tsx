import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { placementMenuOptions, type AppPlacement, type PlacementOptionId, type TerminalLayoutKind } from "./appPlacement";

const iconProps = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;

/** The shaded region of a preview tile: where the app lands for that placement (percent of the mini screen). */
const PREVIEW_ZONE: Record<PlacementOptionId, CSSProperties> = {
  panel: { top: 0, bottom: 0, right: 0, width: "22%" },
  "split-right": { top: 0, bottom: 0, right: 0, width: "50%" },
  "split-bottom": { left: 0, right: 0, bottom: 0, height: "50%" },
  full: { top: 3, right: 3, bottom: 3, left: 3 },
  free: { top: "10%", right: "9%", width: "40%", height: "50%" },
};

/** The menu item that matches a placement; a split on the left or top has none (it comes from a drag only). */
export function currentOption(placement: AppPlacement): PlacementOptionId | null {
  if (placement.mode === "panel") return "panel";
  if (placement.mode === "full") return "full";
  if (placement.mode === "free") return "free";
  if (placement.edge === "right") return "split-right";
  if (placement.edge === "bottom") return "split-bottom";
  return null;
}

const ITEM_SELECTOR = '[role="menuitemradio"]:not(:disabled)';

/**
 * Where the hosted app is placed, for keyboard and non-drag use. Escape and a selection return
 * focus to the trigger; moving focus out just closes the menu and leaves focus where it went.
 */
export function AppPlacementMenu({ layout, current, onSelect }: {
  layout: TerminalLayoutKind;
  current: AppPlacement;
  onSelect: (id: PlacementOptionId) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = currentOption(current);

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLButtonElement>(ITEM_SELECTOR)?.focus();
  }, [open]);

  // A press outside the button and the menu closes it (focus does not always move on a plain click).
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const choose = (id: PlacementOptionId) => {
    setOpen(false);
    onSelect(id);
    triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR) ?? []);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1);
    items[next].focus();
  };

  return (
    <div
      className="app-placement"
      ref={wrapRef}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && !(next && wrapRef.current?.contains(next))) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        className="app-panel-icon-button app-placement-trigger"
        type="button"
        aria-label="Place app"
        title="Place app"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <svg {...iconProps}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></svg>
      </button>
      {open && (
        <div ref={menuRef} className="app-panel-menu app-placement-menu" role="menu" aria-label="Place app" onKeyDown={onMenuKeyDown}>
          {placementMenuOptions(layout).map((option) => (
            <button
              key={option.id}
              className="app-placement-option"
              type="button"
              role="menuitemradio"
              aria-checked={active === option.id}
              disabled={option.disabled}
              onClick={() => choose(option.id)}
            >
              <span className="app-placement-preview">
                <span className="app-placement-preview-zone" style={PREVIEW_ZONE[option.id]} aria-hidden="true" />
                <span className="app-placement-preview-label">{option.label}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
