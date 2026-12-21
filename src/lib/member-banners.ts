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
 *
 * The `?v=` version is the cache-buster: banner artwork lives at a fixed
 * filename, and browsers + the service worker cache images cache-first by
 * URL, so replacing/renaming the file alone keeps serving the old image.
 * Bump `?v=` every time the artwork files are replaced.
 */
export const MEMBER_BANNER_TEMPLATES: MemberBannerTemplate[] = [
  { id: "maple", label: "Maple Flame", image: "/member-banners/banner-maple.svg?v=3" },
  { id: "sakura", label: "Sakura Flame", image: "/member-banners/banner-sakura.svg?v=3" },
  { id: "ginkgo", label: "Ginkgo Flame", image: "/member-banners/banner-ginkgo.png?v=2" },
];

export function isBannerThemeId(value: unknown): value is BannerThemeId {
  return value === "maple" || value === "sakura" || value === "ginkgo";
}

export function getBannerTemplate(id: BannerThemeId | null | undefined): MemberBannerTemplate | null {
  if (!id) return null;
  return MEMBER_BANNER_TEMPLATES.find((t) => t.id === id) ?? null;
}
