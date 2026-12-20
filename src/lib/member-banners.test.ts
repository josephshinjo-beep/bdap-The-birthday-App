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
      expect(existsSync(join(process.cwd(), "public", t.image))).toBe(true);
    }
  });

  it("validates theme ids", () => {
    expect(isBannerThemeId("maple")).toBe(true);
    expect(isBannerThemeId("")).toBe(false);
    expect(isBannerThemeId(null)).toBe(false);
    expect(isBannerThemeId("gold")).toBe(false);
  });
});

describe("banner gating (mock mirrors the database rule)", () => {
  it("accounts without a banner in the database cannot pick one", async () => {
    setDemoUser("u-kabir");
    await expect(data.updateBannerTheme("sakura")).rejects.toMatchObject({ code: "not_allowed" });
  });

  it("members carry no banner by default", async () => {
    setDemoUser("u-kabir");
    const members = await data.listMembers("r-cseb");
    const me = members.find((m) => m.userId === "u-kabir");
    expect(me?.bannerTheme ?? null).toBeNull();
  });
});
