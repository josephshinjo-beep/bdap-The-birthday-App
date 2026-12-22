import { describe, expect, it } from "vitest";
import { needsExtraUpi, shouldNotifyUpiCapacity } from "./upi-capacity";

describe("needsExtraUpi", () => {
  it("stays quiet at 20 members with one UPI ID", () => {
    expect(needsExtraUpi(20, 1)).toBe(false);
  });

  it("alerts at 21 members with one UPI ID", () => {
    expect(needsExtraUpi(21, 1)).toBe(true);
  });

  it("stays quiet once a second UPI ID exists", () => {
    expect(needsExtraUpi(60, 2)).toBe(false);
  });

  it("stays quiet with no UPI ID (a different problem)", () => {
    expect(needsExtraUpi(60, 0)).toBe(false);
  });
});

describe("shouldNotifyUpiCapacity", () => {
  const now = new Date("2026-12-22T10:00:00Z");

  it("notifies the first time the threshold is crossed", () => {
    expect(
      shouldNotifyUpiCapacity({ memberCount: 21, activeUpiCount: 1, lastNotifiedAt: null, lastMemberCount: null, now }),
    ).toBe(true);
  });

  it("does not spam on every join after the first alert", () => {
    expect(
      shouldNotifyUpiCapacity({
        memberCount: 25,
        activeUpiCount: 1,
        lastNotifiedAt: "2026-12-21T10:00:00Z",
        lastMemberCount: 21,
        now,
      }),
    ).toBe(false);
  });

  it("re-notifies after 7 days if still on one UPI ID", () => {
    expect(
      shouldNotifyUpiCapacity({
        memberCount: 22,
        activeUpiCount: 1,
        lastNotifiedAt: "2026-12-15T10:00:00Z",
        lastMemberCount: 21,
        now,
      }),
    ).toBe(true);
  });

  it("re-notifies sooner after 10 more members join", () => {
    expect(
      shouldNotifyUpiCapacity({
        memberCount: 31,
        activeUpiCount: 1,
        lastNotifiedAt: "2026-12-21T10:00:00Z",
        lastMemberCount: 21,
        now,
      }),
    ).toBe(true);
  });

  it("never notifies when a second UPI ID was added", () => {
    expect(
      shouldNotifyUpiCapacity({ memberCount: 40, activeUpiCount: 2, lastNotifiedAt: null, lastMemberCount: null, now }),
    ).toBe(false);
  });
});
