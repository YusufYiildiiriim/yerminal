import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { placementMenuOptions, type AppPlacement, type PlacementOptionId, type TerminalLayoutKind } from "./appPlacement";
import { currentOption } from "./AppPlacementMenu";

const MENU_WIDTH = 200;
const MENU_HEIGHT = 290;
const VIEWPORT_PAD = 8;

const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const, focusable: false as const };

/**
 * Context menu for an open app (opened by right-clicking its button on the right rail).
 * Uses `role="menu"` so the hosted native window hides behind a snapshot while the menu is open.
 */
export function AppContextMenu({ appName, free, layout, placement, anchor, onToggleMode, onChoosePlacement, onChangeIcon, onCloseApp, onClose }: {
  appName: string;
  free: boolean;
  layout: TerminalLayoutKind;
  placement: AppPlacement;
  anchor: { top: number; left: number };
  onToggleMode: () => void;
  onChoosePlacement: (id: PlacementOptionId) => void;
  onChangeIcon?: () => void;
  onCloseApp: () => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const activePlacement = currentOption(placement);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)')?.focus();
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onCloseRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? []);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1);
    items[next].focus();
  };

  const left = Math.max(VIEWPORT_PAD, Math.min(anchor.left, window.innerWidth - MENU_WIDTH - VIEWPORT_PAD));
  const top = Math.max(VIEWPORT_PAD, Math.min(anchor.top, window.innerHeight - MENU_HEIGHT - VIEWPORT_PAD));

  return (
    <div
      ref={menuRef}
      className="app-context-menu"
      role="menu"
      aria-label={appName}
      style={{ top, left }}
      onKeyDown={onMenuKeyDown}
    >
      <div className="app-context-menu-title" title={appName}>{appName}</div>
      <button
        className="app-context-menu-item"
        type="button"
        role="menuitemcheckbox"
        aria-checked={free}
        onClick={() => { onToggleMode(); onClose(); }}
      >
        <span className="app-context-menu-icon">
          {free
            ? <svg {...iconProps}><rect x="7" y="7" width="10" height="10" rx="1.5" strokeDasharray="2.5 2" /><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>
            : <svg {...iconProps}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>}
        </span>
        <span className="app-context-menu-label">Free window</span>
        <span className="app-context-menu-state">{free ? "On" : "Off"}</span>
      </button>
      <div className="app-context-menu-sep" role="separator" />
      <div className="app-context-menu-group-label">Placement</div>
      {placementMenuOptions(layout).map((option) => (
        <button
          key={option.id}
          className="app-context-menu-item"
          type="button"
          role="menuitemradio"
          aria-checked={activePlacement === option.id}
          disabled={option.disabled}
          onClick={() => { onChoosePlacement(option.id); onClose(); }}
        >
          <span className="app-context-menu-dot" aria-hidden="true" />
          <span className="app-context-menu-label">{option.label}</span>
        </button>
      ))}
      <div className="app-context-menu-sep" role="separator" />
      {onChangeIcon && (
        <button
          className="app-context-menu-item"
          type="button"
          role="menuitem"
          onClick={() => { onChangeIcon(); }}
        >
          <span className="app-context-menu-icon">
            <svg {...iconProps}><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></svg>
          </span>
          <span className="app-context-menu-label">Change icon…</span>
        </button>
      )}
      <button
        className="app-context-menu-item app-context-menu-danger"
        type="button"
        role="menuitem"
        onClick={() => { onCloseApp(); onClose(); }}
      >
        <span className="app-context-menu-icon">
          <svg {...iconProps}><path d="M7 7l10 10M17 7L7 17" /></svg>
        </span>
        <span className="app-context-menu-label">Close</span>
      </button>
    </div>
  );
}
