export type BannerThemeId = "maple" | "sakura" | "ginkgo";

export interface MemberBannerTemplate {
  id: BannerThemeId;
  label: string;
  image: string;
}

/**
 * Profile banner templates (flame-ring avatar disc on the left, branch art
 * and bell on the right; the middle is left clear for the person's name).
 * A banner only exists for accounts the owner enables in the database by
 * setting `profiles.banner_theme` — everyone else simply has none.
 */
export const MEMBER_BANNER_TEMPLATES: MemberBannerTemplate[] = [
  { id: "maple", label: "Maple Flame", image: "/member-banners/banner-maple.png" },
  { id: "sakura", label: "Sakura Flame", image: "/member-banners/banner-sakura.png" },
  { id: "ginkgo", label: "Ginkgo Flame", image: "/member-banners/banner-ginkgo.png" },
];

export function isBannerThemeId(value: unknown): value is BannerThemeId {
  return value === "maple" || value === "sakura" || value === "ginkgo";
}

export function getBannerTemplate(id: BannerThemeId | null | undefined): MemberBannerTemplate | null {
  if (!id) return null;
  return MEMBER_BANNER_TEMPLATES.find((t) => t.id === id) ?? null;
}
