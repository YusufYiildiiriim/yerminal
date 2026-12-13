/**
 * The Add button of the approval window stays disabled for a short time after a request is shown,
 * so a click or key press meant for another window (the approval window takes focus when it opens)
 * cannot approve an app the user has not seen.
 */
export const APPROVAL_ARM_DELAY_MS = 700;

/** True once the request shown at `shownAtMs` may be approved; false while it is unknown. */
export function approvalArmed(shownAtMs: number | null, nowMs: number): boolean {
  return shownAtMs !== null && nowMs - shownAtMs >= APPROVAL_ARM_DELAY_MS;
}
