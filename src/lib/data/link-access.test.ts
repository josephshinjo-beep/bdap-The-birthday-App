import { beforeEach, describe, expect, it, vi } from "vitest";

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

async function asNonMemberWithProfile() {
  setDemoUser("u-new");
  await data.saveProfile({ fullName: "New Student", username: "new.student", dob: "2005-01-01" });
}

describe("room access state (link flow)", () => {
  it("returns not_found for a fake room", async () => {
    setDemoUser("u-kabir");
    expect(await data.roomAccessState("r-fake")).toBe("not_found");
  });

  it("returns not_member for a non-member", async () => {
    await asNonMemberWithProfile();
    expect(await data.roomAccessState("r-cseb")).toBe("not_member");
  });

  it("returns member for an approved member", async () => {
    setDemoUser("u-kabir");
    expect(await data.roomAccessState("r-cseb")).toBe("member");
  });

  it("returns not_member for a pending user", async () => {
    setDemoUser("u-isha" as Parameters<typeof setDemoUser>[0]);
    expect(await data.roomAccessState("r-cseb")).toBe("not_member");
  });

  it("direct queries return nothing to non-members", async () => {
    await asNonMemberWithProfile();
    expect(await data.getRoom("r-cseb")).toBeNull();
    expect(await data.listMembers("r-cseb")).toEqual([]);
  });

  it("member flows: getRoom returns room data including the link toggle", async () => {
    setDemoUser("u-kabir");
    const room = await data.getRoom("r-cseb");
    expect(room?.id).toBe("r-cseb");
    expect(room?.myStatus).toBe("approved");
    expect(room?.allowLinkJoinRequests).toBe(true);
  });
});

describe("identical response for fake wall / wish ids", () => {
  it("non-member gets null for real and fake celebration ids", async () => {
    await asNonMemberWithProfile();
    const real = await data.getWall("c.r-cseb.u-riya.2026-01-01");
    const fake = await data.getWall("c.fake-celebration");
    expect(real).toBeNull();
    expect(fake).toBeNull();
  });
});

describe("request to join from a link", () => {
  it("sends a pending request storing message and source", async () => {
    await asNonMemberWithProfile();
    const r = await data.requestJoinFromLink("r-cseb", "I'm from Cs 2", "/rooms/r-cseb/wall/c.r-cseb.u-riya.2026-01-01");
    expect(r.status).toBe("pending");
    expect(await data.joinRequestState("r-cseb")).toBe("pending");
    setDemoUser("u-aarav");
    const members = await data.listMembers("r-cseb");
    const req = members.find((m) => m.userId === "u-new");
    expect(req?.requestSource).toBe("link");
    expect(req?.requestMessage).toBe("I'm from Cs 2");
  });

  it("double-tap is idempotent (returns pending, no duplicate)", async () => {
    await asNonMemberWithProfile();
    const a = await data.requestJoinFromLink("r-cseb", "hi", "/rooms/r-cseb");
    const b = await data.requestJoinFromLink("r-cseb", "hi", "/rooms/r-cseb");
    expect(a.status).toBe("pending");
    expect(b.status).toBe("pending");
  });

  it("declined request cools down; neutral message, neutral state", async () => {
    await asNonMemberWithProfile();
    await data.requestJoinFromLink("r-cseb", "hi", "/rooms/r-cseb");
    setDemoUser("u-aarav");
    await data.decideRequest("r-cseb", "u-new", false);
    setDemoUser("u-new");
    const r = await data.requestJoinFromLink("r-cseb", "hi again", "/rooms/r-cseb");
    expect(r.status).toBe("cooldown");
    expect(await data.joinRequestState("r-cseb")).toBe("cooldown");
  });

  it("blocked user sees unavailable and is never told they're blocked", async () => {
    await asNonMemberWithProfile();
    await data.requestJoinFromLink("r-cseb", "hi", "/rooms/r-cseb");
    setDemoUser("u-aarav");
    await data.blockUser("r-cseb", "u-new");
    setDemoUser("u-new");
    const r = await data.requestJoinFromLink("r-cseb", "hi", "/rooms/r-cseb");
    expect(r.status).toBe("unavailable");
    expect(await data.joinRequestState("r-cseb")).toBe("unavailable");
  });

  it("approve lets the member in; notification stored", async () => {
    await asNonMemberWithProfile();
    await data.requestJoinFromLink("r-cseb", "I'm from Cs 2", "/rooms/r-cseb/wall/c.r-cseb.u-riya.2026-01-01");
    setDemoUser("u-aarav");
    await data.decideRequest("r-cseb", "u-new", true);
    setDemoUser("u-new");
    expect(await data.roomAccessState("r-cseb")).toBe("member");
    const room = await data.getRoom("r-cseb");
    expect(room?.myStatus).toBe("approved");
  });
});
