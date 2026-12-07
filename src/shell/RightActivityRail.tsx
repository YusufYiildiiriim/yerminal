// Right activity rail (issue #100): the Apps button shows or hides the app panel, the bottom button turns auto-hide on or off.
// It mirrors the left rail; UI and Code buttons come with the later stage work.
export function RightActivityRail({ appsOpen, onToggleApps, autoHide, onToggleAutoHide }: {
  appsOpen: boolean;
  onToggleApps: () => void;
  autoHide: boolean;
  onToggleAutoHide: () => void;
}) {
  return <nav className="right-rail" aria-label="Right activity rail">
    <button className="right-rail-button" type="button" aria-label="Apps" aria-pressed={appsOpen} title={appsOpen ? "Hide apps" : "Show apps"} onClick={onToggleApps}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg>
    </button>
    <button className="right-rail-button right-rail-autohide" type="button" aria-label={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} aria-pressed={autoHide} title={autoHide ? "Keep app panel visible" : "Automatically hide app panel"} onClick={onToggleAutoHide}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></svg>
    </button>
  </nav>;
}
