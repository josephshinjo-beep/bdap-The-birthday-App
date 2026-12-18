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

describe("pending join requests are visible to admins", () => {
  it("dashboard summary carries pendingCount for the moderator", async () => {
    setDemoUser("u-aarav"); // moderator of r-cseb; u-isha is pending
    const rooms = await data.myRooms();
    expect(rooms.find((r) => r.id === "r-cseb")?.pendingCount).toBe(1);
  });

  it("co-moderator also sees the count; plain members do not", async () => {
    setDemoUser("u-meera" as Parameters<typeof setDemoUser>[0]); // co-moderator
    expect((await data.myRooms()).find((r) => r.id === "r-cseb")?.pendingCount).toBe(1);

    setDemoUser("u-kabir"); // member
    expect((await data.myRooms()).find((r) => r.id === "r-cseb")?.pendingCount).toBe(0);
    const members = await data.listMembers("r-cseb");
    expect(members.some((m) => m.status === "pending")).toBe(false);
  });

  it("admin member list includes the pending request and approving clears it", async () => {
    setDemoUser("u-aarav");
    const members = await data.listMembers("r-cseb");
    expect(members.find((m) => m.userId === "u-isha")?.status).toBe("pending");

    await data.decideRequest("r-cseb", "u-isha", true);
    expect((await data.myRooms()).find((r) => r.id === "r-cseb")?.pendingCount).toBe(0);
    expect((await data.listMembers("r-cseb")).find((m) => m.userId === "u-isha")?.status).toBe("approved");
  });
});
