import { describe, expect, it } from "vitest";
import { instantComposerGuidance, instantGroupCap, instantPostBlock, instantQuotaForUser } from "./instant-quota";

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

describe("instantPostBlock + guidance (public/private/photo matrix)", () => {
  const base = { hasPublicTextInstant: false, hasPrivateTextInstant: false, isPrivate: false, hasPhoto: false, remainingPhotos: 6 };

  it("never blocks a photo Instant with the text rules, caption or not", () => {
    expect(instantPostBlock({ ...base, hasPublicTextInstant: true, hasPrivateTextInstant: true, hasPhoto: true })).toBeNull();
    expect(instantPostBlock({ ...base, hasPhoto: true, remainingPhotos: 0 })).toBe("photo_limit");
  });

  it("counts public text and private text separately", () => {
    // Public note left -> private still allowed, second public blocked.
    expect(instantPostBlock({ ...base, hasPublicTextInstant: true, isPrivate: true })).toBeNull();
    expect(instantPostBlock({ ...base, hasPublicTextInstant: true })).toBe("public_text_already_posted");
    // Private left -> public still allowed, second private blocked.
    expect(instantPostBlock({ ...base, hasPrivateTextInstant: true })).toBeNull();
    expect(instantPostBlock({ ...base, hasPrivateTextInstant: true, isPrivate: true })).toBe("private_text_already_posted");
  });

  it("screenshot state: photo limit + public note -> offer private, never contradict", () => {
    const input = { ...base, hasPublicTextInstant: true, remainingPhotos: 0 };
    const g = instantComposerGuidance(input);
    expect(g).toContain("Photo limit reached");
    expect(g).toContain("one private message");
    expect(g).toContain("delete your existing Instant");
    expect(g).not.toContain("You can still leave a note");
    expect(g).not.toContain("Add a photo");
    // Ticking Private in that state enables posting.
    expect(instantPostBlock({ ...input, isPrivate: true })).toBeNull();
  });

  it("photo limit + both texts left -> delete existing Instant to add new", () => {
    const g = instantComposerGuidance({ ...base, hasPublicTextInstant: true, hasPrivateTextInstant: true, remainingPhotos: 0 });
    expect(g).toContain("Delete your existing Instant to add a new one");
    expect(g).not.toContain("Add a photo");
  });

  it("photo limit + no text yet -> text note still allowed", () => {
    expect(instantPostBlock({ ...base, remainingPhotos: 0 })).toBeNull();
    expect(instantComposerGuidance({ ...base, remainingPhotos: 0 })).toContain("still leave a text note");
  });

  it("quota left + public note -> add photo or private or delete", () => {
    const g = instantComposerGuidance({ ...base, hasPublicTextInstant: true });
    expect(g).toContain("Add a photo");
    expect(g).toContain("Private message");
    expect(g).toContain("delete your existing Instant");
  });
});
