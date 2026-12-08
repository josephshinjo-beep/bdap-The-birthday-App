import { describe, expect, it } from "vitest";
import { buildUpiLink, buildWhatsAppPayLink, isValidUpiId, naviLink, pickUpiAccount, type RotationAccount } from "./upi";

const acc = (id: string, sortOrder: number, assignedCount = 0, ownerUserId: string | null = null, active = true): RotationAccount => ({
  id,
  sortOrder,
  assignedCount,
  ownerUserId,
  active,
});

describe("pickUpiAccount", () => {
  it("fills the first account until it is full", () => {
    const r = pickUpiAccount([acc("a", 0, 19), acc("b", 1, 0)], "bday", 20);
    expect(r).toEqual({ accountId: "a", allFull: false });
  });

  it("gives the 21st payer the second UPI ID", () => {
    const r = pickUpiAccount([acc("a", 0, 20), acc("b", 1, 0)], "bday", 20);
    expect(r).toEqual({ accountId: "b", allFull: false });
  });

  it("respects sort order, not array order", () => {
    const r = pickUpiAccount([acc("b", 1), acc("a", 0)], "bday", 20);
    expect(r.accountId).toBe("a");
  });

  it("skips an account owned by the birthday person", () => {
    const r = pickUpiAccount([acc("mod", 0, 0, "bday"), acc("b", 1)], "bday", 20);
    expect(r.accountId).toBe("b");
  });

  it("skips inactive accounts", () => {
    const r = pickUpiAccount([acc("a", 0, 0, null, false), acc("b", 1)], "bday", 20);
    expect(r.accountId).toBe("b");
  });

  it("uses the least-filled account when all are full and reports it", () => {
    const r = pickUpiAccount([acc("a", 0, 25), acc("b", 1, 21), acc("c", 2, 22)], "bday", 20);
    expect(r).toEqual({ accountId: "b", allFull: true });
  });

  it("breaks least-filled ties by sort order", () => {
    const r = pickUpiAccount([acc("b", 1, 20), acc("a", 0, 20)], "bday", 20);
    expect(r).toEqual({ accountId: "a", allFull: true });
  });

  it("returns null when nothing is eligible", () => {
    expect(pickUpiAccount([acc("mod", 0, 0, "bday")], "bday", 20)).toEqual({ accountId: null, allFull: false });
    expect(pickUpiAccount([], "bday", 20)).toEqual({ accountId: null, allFull: false });
  });
});

describe("buildUpiLink", () => {
  it("builds a link with amount and note", () => {
    expect(buildUpiLink({ upiId: "aarav@okaxis", payeeName: "Aarav S", amount: 50, note: "Riya birthday" })).toBe(
      "upi://pay?pa=aarav@okaxis&pn=Aarav%20S&am=50.00&cu=INR&tn=Riya%20birthday",
    );
  });

  it("omits the amount for any-amount rooms", () => {
    expect(buildUpiLink({ upiId: "a@ybl", payeeName: "A", amount: null })).toBe("upi://pay?pa=a@ybl&pn=A&cu=INR");
  });

  it("keeps the UPI ID's @ unencoded (some UPI apps can't read %40)", () => {
    const link = buildUpiLink({ upiId: " riya.k-2@okhdfcbank ", payeeName: "Riya", amount: 100 });
    expect(link).toContain("pa=riya.k-2@okhdfcbank&");
    expect(link).not.toContain("%40");
  });

  it("strips characters UPI apps reject from the name and note", () => {
    const link = buildUpiLink({ upiId: "a@ybl", payeeName: "José & Co's 🎂", amount: 300, note: "Bus trip CSE-B · 2nd Year 🚌" });
    expect(link).toBe("upi://pay?pa=a@ybl&pn=Jose%20Co%20s&am=300.00&cu=INR&tn=Bus%20trip%20CSE-B%202nd%20Year");
  });

  it("caps the note at 40 characters and never sends an empty name", () => {
    const link = buildUpiLink({ upiId: "a@ybl", payeeName: "🎂", amount: 1, note: "x".repeat(80) });
    expect(link).toContain("pn=Payee&");
    expect(link).toMatch(/tn=x{40}$/);
  });
});

describe("buildWhatsAppPayLink", () => {
  const text = (url: string) => decodeURIComponent(url.slice("https://wa.me/?text=".length));

  it("opens WhatsApp with the amount, payee and UPI link in the message", () => {
    const url = buildWhatsAppPayLink({ upiId: "aarav@okaxis", payeeName: "Aarav S", amount: 50, note: "Riya birthday" });
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    const msg = text(url);
    expect(msg).toContain("Paying ₹50 for Riya birthday.");
    expect(msg).toContain("To Aarav S (aarav@okaxis)");
    expect(msg).toContain("upi://pay?pa=aarav@okaxis&pn=Aarav%20S&am=50.00&cu=INR&tn=Riya%20birthday");
  });

  it("handles any-amount rooms and a missing payee name", () => {
    const msg = text(buildWhatsAppPayLink({ upiId: "a@ybl", payeeName: "", amount: null, note: "Bus trip" }));
    expect(msg).toContain("Paying for Bus trip.");
    expect(msg).toContain("To a@ybl");
  });
});

describe("isValidUpiId", () => {
  it("accepts handles and rejects junk", () => {
    expect(isValidUpiId("riya.k-2@okhdfcbank")).toBe(true);
    expect(isValidUpiId("no-at-sign")).toBe(false);
    expect(isValidUpiId("a@1")).toBe(false);
  });
});

describe("naviLink", () => {
  const link = "upi://pay?pa=a@okaxis&pn=A&am=50.00&cu=INR";
  it("pins the payment to Navi on Android", () => {
    expect(naviLink(link, true)).toBe("intent://pay?pa=a@okaxis&pn=A&am=50.00&cu=INR#Intent;scheme=upi;package=com.naviapp;end");
  });
  it("keeps the plain link elsewhere", () => {
    expect(naviLink(link, false)).toBe(link);
  });
});
