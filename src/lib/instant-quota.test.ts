import { describe, expect, it } from "vitest";
import { instantGroupCap, instantPostBlock, instantQuotaForUser } from "./instant-quota";

const members = (n: number) => Array.from({ length: n }, (_, i) => `u${i + 1}`);

describe("Instant image quota", () => {
  it("matches the worked example (N=10, G=14, P=7)", () => {
    expect(instantGroupCap(10)).toBe(14);
    // Start: U=0, R=14, Z=9 -> A1 = min(7, 14-9) = 5
    expect(instantQuotaForUser(members(10), {}, "u1").remaining).toBe(5);
    // User 1 uploads 4: U=4, R=10 -> A1 = min(3, 1) = 1, A2 = min(7, 2) = 2
    expect(instantQuotaForUser(members(10), { u1: 4 }, "u1").remaining).toBe(1);
    expect(instantQuotaForUser(members(10), { u1: 4 }, "u2").remaining).toBe(2);
    // User 1 uploaded only 1: R=13 -> A2 = min(7, 13-8) = 5
    expect(instantQuotaForUser(members(10), { u1: 1 }, "u2").remaining).toBe(5);
  });

  it("handles N=1 (G=2, no reserved slots)", () => {
    const q = instantQuotaForUser(members(1), {}, "u1");
    expect(q.groupCap).toBe(2);
    expect(q.remaining).toBe(2);
    expect(instantQuotaForUser(members(1), { u1: 2 }, "u1").remaining).toBe(0);
  });

  it("caps a user at P=7 even with group slots free", () => {
    const uploads = Object.fromEntries(members(20).map((id) => [id, 1]));
    uploads.u1 = 7;
    expect(instantQuotaForUser(members(20), uploads, "u1").remaining).toBe(0);
  });

  it("reserves 1 slot for every member who has not uploaded", () => {
    // N=3, G=5. u1 took 2, u2/u3 still at 0: R=3, Z=2 -> A1 = min(5, 1) = 1
    expect(instantQuotaForUser(members(3), { u1: 2 }, "u1").remaining).toBe(1);
    // u1 takes that one too: R=2, Z=2 -> A1 = 0, but u2 still has their slot.
    expect(instantQuotaForUser(members(3), { u1: 3 }, "u1").remaining).toBe(0);
    expect(instantQuotaForUser(members(3), { u1: 3 }, "u2").remaining).toBe(1);
  });

  it("blocks everyone once the group cap is full, and never goes negative", () => {
    const uploads = { u1: 7, u2: 7 };
    expect(instantQuotaForUser(members(10), uploads, "u1").remaining).toBe(0);
    expect(instantQuotaForUser(members(10), { u1: 20 }, "u1").remaining).toBe(0);
  });
});

describe("instantPostBlock", () => {
  it("never blocks a photo Instant with the text rule, caption or not", () => {
    expect(instantPostBlock({ hasTextInstant: true, hasPhoto: true, remainingPhotos: 6 })).toBeNull();
  });
  it("blocks a second text-only Instant", () => {
    expect(instantPostBlock({ hasTextInstant: true, hasPhoto: false, remainingPhotos: 6 })).toBe("text_already_posted");
  });
  it("allows a first text Instant and blocks photo only at quota", () => {
    expect(instantPostBlock({ hasTextInstant: false, hasPhoto: false, remainingPhotos: 0 })).toBeNull();
    expect(instantPostBlock({ hasTextInstant: false, hasPhoto: true, remainingPhotos: 0 })).toBe("photo_limit");
  });
});
