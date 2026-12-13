import { describe, expect, it } from "vitest";
import { APPROVAL_ARM_DELAY_MS, approvalArmed } from "../../src/features/bridge/approvalArm";

describe("approvalArmed", () => {
  it("stays disarmed until the delay has passed since the request was shown", () => {
    expect(approvalArmed(1_000, 1_000)).toBe(false);
    expect(approvalArmed(1_000, 1_000 + APPROVAL_ARM_DELAY_MS - 1)).toBe(false);
    expect(approvalArmed(1_000, 1_000 + APPROVAL_ARM_DELAY_MS)).toBe(true);
  });

  it("is disarmed when no request has been shown", () => {
    expect(approvalArmed(null, 10_000_000)).toBe(false);
  });

  it("is disarmed when the clock is before the show time", () => {
    expect(approvalArmed(5_000, 4_000)).toBe(false);
  });
});
