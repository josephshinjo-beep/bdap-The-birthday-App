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

describe("leaving a room", () => {
  it("moderator leaving hands main control to the co-moderator", async () => {
    setDemoUser("u-aarav"); // moderator of r-cseb; u-meera is co-moderator
    await data.leaveRoom("r-cseb");
    expect((await data.myRooms()).map((r) => r.id)).not.toContain("r-cseb");

    setDemoUser("u-kabir");
    const members = await data.listMembers("r-cseb");
    expect(members.find((m) => m.userId === "u-aarav")).toBeUndefined();
    expect(members.find((m) => m.userId === "u-meera")?.role).toBe("moderator");
    // The departed moderator's birthday surprise no longer shows.
    const celebrations = await data.adminCelebrations("r-cseb").catch(() => []);
    expect(celebrations.map((c) => c.birthdayUserId)).not.toContain("u-aarav");
  });

  it("member leaving removes their upcoming celebration", async () => {
    setDemoUser("u-aarav");
    await data.startBirthday("r-cseb", "u-kabir");
    expect((await data.adminCelebrations("r-cseb")).some((c) => c.birthdayUserId === "u-kabir")).toBe(true);

    setDemoUser("u-kabir");
    await data.leaveRoom("r-cseb");

    setDemoUser("u-aarav");
    expect((await data.adminCelebrations("r-cseb")).some((c) => c.birthdayUserId === "u-kabir")).toBe(false);
    expect((await data.listMembers("r-cseb")).some((m) => m.userId === "u-kabir")).toBe(false);
  });

  it("sole member leaving deletes the room", async () => {
    setDemoUser("u-kabir");
    const { roomId } = await data.createRoom({
      name: "Solo room",
      college: "",
      amountMode: "suggested",
      amount: 50,
      payersPerUpi: 20,
      remindWeekBefore: false,
      remindDayBefore: true,
      remindOnDay: true,
      remindWeekBeforeAt: "18:00",
      remindDayBeforeAt: "18:00",
      remindOnDayAt: "07:30",
      sendBirthdayWish: true,
      autoCelebrate: false,
      allowLinkJoinRequests: true,
      upiAccounts: [],
    });
    await data.leaveRoom(roomId);
    expect((await data.myRooms()).map((r) => r.id)).not.toContain(roomId);
    expect(await data.getRoom(roomId)).toBeNull();
  });
});
