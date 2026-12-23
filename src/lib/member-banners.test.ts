import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEMBER_BANNER_TEMPLATES, isBannerThemeId } from "./member-banners";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

type MockModule = typeof import("./data/mock");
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
  ({ mockApi: data, setDemoUser } = await import("./data/mock"));
});

describe("member banner templates", () => {
  it("has the three templates with artwork files present", () => {
    expect(MEMBER_BANNER_TEMPLATES.map((t) => t.id)).toEqual(["maple", "sakura", "ginkgo"]);
    for (const t of MEMBER_BANNER_TEMPLATES) {
      expect(existsSync(join(process.cwd(), "public", t.image.split("?")[0]!))).toBe(true);
    }
  });

  it("validates theme ids", () => {
    expect(isBannerThemeId("maple")).toBe(true);
    expect(isBannerThemeId("")).toBe(false);
    expect(isBannerThemeId(null)).toBe(false);
    expect(isBannerThemeId("gold")).toBe(false);
    expect(isBannerThemeId("custom:galaxy-party-abc123")).toBe(true);
    expect(isBannerThemeId("custom:Bad Slug")).toBe(false);
    expect(isBannerThemeId("custom:")).toBe(false);
  });
});

describe("banner gating (mock mirrors the database rule)", () => {
  it("accounts without a banner in the database cannot pick one", async () => {
    setDemoUser("u-new");
    await data.saveProfile({ fullName: "New Student", username: "new.student", dob: "2005-01-01" });
    await expect(data.updateBannerTheme("sakura")).rejects.toMatchObject({ code: "not_allowed" });
  });

  it("members without a banner carry none", async () => {
    setDemoUser("u-aarav");
    const members = await data.listMembers("r-cseb");
    const filler = members.find((m) => m.userId === "u-f0");
    expect(filler?.bannerTheme ?? null).toBeNull();
  });

  it("local demo accounts are pre-enabled and can switch templates", async () => {
    setDemoUser("u-kabir");
    const before = await data.getSession();
    expect(before?.profile?.bannerTheme).toBe("ginkgo");
    await data.updateBannerTheme("sakura");
    const after = await data.getSession();
    expect(after?.profile?.bannerTheme).toBe("sakura");
    const members = await data.listMembers("r-cseb");
    expect(members.find((m) => m.userId === "u-kabir")?.bannerTheme).toBe("sakura");
    expect(members.find((m) => m.userId === "u-aarav")?.bannerTheme).toBe("maple");
  });
});
