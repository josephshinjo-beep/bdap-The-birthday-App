import { describe, expect, it } from "vitest";
import { autoPayersPerUpi, buildUpiLink, isValidUpiId, naviLink, parseUpiQrPayload, UPI_APPS, upiAppLink, openUpiAppLink, pickUpiAccount, type RotationAccount } from "./upi";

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

describe("autoPayersPerUpi", () => {
  it("divides eligible payers evenly across active eligible UPI IDs", () => {
    expect(autoPayersPerUpi(60, 3)).toBe(20);
    expect(autoPayersPerUpi(59, 3)).toBe(20);
    expect(autoPayersPerUpi(10, 3)).toBe(4);
    expect(autoPayersPerUpi(9, 1)).toBe(9);
    expect(autoPayersPerUpi(0, 2)).toBe(1);
    expect(autoPayersPerUpi(10, 0)).toBe(1);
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

describe("parseUpiQrPayload", () => {
  it("parses NPCI upi://pay links", () => {
    expect(parseUpiQrPayload("upi://pay?pa=aarav.s@okaxis&pn=Aarav%20Sharma&cu=INR")).toEqual({
      upiId: "aarav.s@okaxis",
      payeeName: "Aarav Sharma",
    });
  });

  it("parses BharatQR / EMVCo payloads", () => {
    const sub = "0010A0000005240115merchant@okhdfc";
    const tag26 = `26${String(sub.length).padStart(2, "0")}${sub}`;
    const name = "Coffee Club";
    const tag59 = `59${String(name.length).padStart(2, "0")}${name}`;
    const emv = `000201010212${tag26}${tag59}6304ABCD`;
    expect(parseUpiQrPayload(emv)).toEqual({
      upiId: "merchant@okhdfc",
      payeeName: "Coffee Club",
    });
  });

  it("rejects non-UPI QR payloads", () => {
    expect(parseUpiQrPayload("https://example.com/menu")).toBeNull();
    expect(parseUpiQrPayload("WIFI:S:Campus;T:WPA;P:1234;;")).toBeNull();
    expect(parseUpiQrPayload("")).toBeNull();
  });
});

describe("upiAppLink", () => {
  const link = "upi://pay?pa=a@okaxis&pn=A&am=50.00&cu=INR";
  it("pins to each app package on Android", () => {
    for (const app of UPI_APPS) {
      expect(upiAppLink(app, link, true)).toBe(
        `intent://pay?pa=a@okaxis&pn=A&am=50.00&cu=INR#Intent;scheme=upi;package=${app.package};end`,
      );
    }
  });
  it("keeps the plain link off Android", () => {
    expect(upiAppLink(UPI_APPS[0]!, link, false)).toBe(link);
  });
  it("lists the major apps first, then more UPI apps, unique ids/packages/schemes", () => {
    expect(UPI_APPS.map((a) => a.id)).toEqual([
      "gpay", "phonepe", "paytm", "bhim", "navi", "amazonpay",
      "cred", "supermoney", "whatsapp", "jupiter", "fampay", "slice",
      "freecharge", "mobikwik", "airtel", "payzapp",
    ]);
    expect(new Set(UPI_APPS.map((a) => a.package)).size).toBe(UPI_APPS.length);
    expect(new Set(UPI_APPS.map((a) => a.scheme)).size).toBe(UPI_APPS.length);
    expect(new Set(UPI_APPS.map((a) => a.icon)).size).toBe(UPI_APPS.length);
  });
});

describe("openUpiAppLink", () => {
  const link = "upi://pay?pa=a@okaxis&pn=A&am=50.00&cu=INR";
  it("just opens the app on Android via browsable scheme, no params, no Play Store fallback", () => {
    for (const app of UPI_APPS.filter((a) => !a.prefillWorks)) {
      const out = openUpiAppLink(app, link, true);
      expect(out).toBe(`intent://${app.openPath}#Intent;scheme=${app.scheme};package=${app.package};end`);
      expect(out).not.toContain("browser_fallback_url");
      expect(out).not.toContain("play.google.com");
      expect(out).not.toContain("pa=");
      expect(out).not.toContain("am=");
    }
  });
  it("Google Pay uses tez://upi/pay (bare tez://open does not resolve)", () => {
    const gpay = UPI_APPS.find((a) => a.id === "gpay")!;
    expect(openUpiAppLink(gpay, link, true)).toBe(
      "intent://upi/pay#Intent;scheme=tez;package=com.google.android.apps.nbu.paisa.user;end",
    );
  });
  it("every app has a self-hosted icon", () => {
    for (const app of UPI_APPS) expect(app.icon).toMatch(/^\/upi-icons\/[a-z]+\.svg$/);
  });
  it("keeps Navi's prefilled link", () => {
    const navi = UPI_APPS.find((a) => a.id === "navi")!;
    expect(openUpiAppLink(navi, link, true)).toBe(upiAppLink(navi, link, true));
  });
  it("keeps the plain link off Android", () => {
    expect(openUpiAppLink(UPI_APPS[0]!, link, false)).toBe(link);
  });
});
