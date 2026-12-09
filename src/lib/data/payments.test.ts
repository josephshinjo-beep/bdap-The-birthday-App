import { beforeEach, describe, expect, it, vi } from "vitest";

// The demo API expects a browser: give it just enough storage to run under Node.
const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

type MockModule = typeof import("./mock");
let data: MockModule["mockApi"];
let setDemoUser: MockModule["setDemoUser"];

beforeEach(async () => {
  // A fresh module means a fresh store, seeded like a first visit.
  vi.resetModules();
  mem.clear();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: storage,
    sessionStorage: storage,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  ({ mockApi: data, setDemoUser } = await import("./mock"));
});

const as = <T,>(who: "u-kabir" | "u-aarav", fn: () => Promise<T>) => {
  setDemoUser(who);
  return fn();
};
const expense = (roomId: string, id: string) =>
  data.listExpenses(roomId).then((all) => all.find((e) => e.id === id)!);

describe("undoing a confirmed payment", () => {
  it("tells the payer and puts them back on the unpaid list", async () => {
    // Kabir says he paid a class split.
    await as("u-kabir", () => data.markExpensePaid("exp-print", true));
    expect((await as("u-aarav", () => expense("r-cseb", "exp-print"))).paidCount).toBe(0);

    // The moderator confirms it, then takes the confirmation back.
    await as("u-aarav", () => data.recordExpensePayment("exp-print", "u-kabir", true));
    const confirmed = await as("u-aarav", () => expense("r-cseb", "exp-print"));
    expect(confirmed.paidCount).toBe(1);

    await as("u-aarav", () => data.recordExpensePayment("exp-print", "u-kabir", false));
    const undone = await as("u-aarav", () => expense("r-cseb", "exp-print"));
    expect(undone.paidCount).toBe(0);

    // Confirming again after taking it back must work too (a once-per-kind index
    // used to make the second confirmation roll back).
    await as("u-aarav", () => data.recordExpensePayment("exp-print", "u-kabir", true));
    expect((await as("u-aarav", () => expense("r-cseb", "exp-print"))).paidCount).toBe(1);
    await as("u-aarav", () => data.recordExpensePayment("exp-print", "u-kabir", false));

    // Easy to miss: the reminder has to count them as unpaid again, not stay put.
    expect(undone.eligibleCount - undone.paidCount).toBe(confirmed.eligibleCount - confirmed.paidCount + 1);
    expect(undone.unpaidCount).toBe(confirmed.unpaidCount + 1);

    const notes = await as("u-kabir", () => data.listNotifications());
    expect(notes.find((n) => n.kind === "payment_rejected")?.title).toBe("Payment not received");
  });

  it("tells the payer on a birthday too, and can confirm again afterwards", async () => {
    const celebrations = await as("u-aarav", () => data.adminCelebrations("r-cseb"));
    const celebration = celebrations.find((c) => c.decision === "celebrate")!;
    expect(celebration).toBeDefined();

    await as("u-aarav", () => data.recordCelebrationPayment(celebration.id, "u-kabir", true));
    await as("u-aarav", () => data.recordCelebrationPayment(celebration.id, "u-kabir", false));

    const afterUndo = await as("u-kabir", () => data.listNotifications());
    expect(afterUndo.map((n) => n.kind)).toContain("payment_rejected");

    // The second confirmation used to fail because of a once-per-kind index.
    await as("u-aarav", () => data.recordCelebrationPayment(celebration.id, "u-kabir", true));
    const payers = await as("u-aarav", () => data.getPayers(celebration.id));
    expect(payers.find((p) => p.userId === "u-kabir")?.paidAt).toBeTruthy();

    const notes = await as("u-kabir", () => data.listNotifications());
    expect(notes.filter((n) => n.kind === "payment_verified").length).toBe(2);
  });
});
