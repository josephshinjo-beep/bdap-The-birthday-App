export type BannerThemeId = "maple" | "sakura" | "ginkgo";

export interface MemberBannerTemplate {
  id: BannerThemeId;
  label: string;
  image: string;
}

/**
 * Profile banner templates. The ids (maple/sakura/ginkgo) are the stored
 * database values and stay unchanged; only the display labels follow the
 * current artwork (Crimson Straw Hat / Stadium Night / Neon Hacker).
 * A banner only exists for accounts the owner enables in the database by
 * setting `profiles.banner_theme` — everyone else simply has none.
 *
 * The `?v=` version is the cache-buster: banner artwork lives at a fixed
 * filename, and browsers + the service worker cache images cache-first by
 * URL, so replacing/renaming the file alone keeps serving the old image.
 * Bump `?v=` every time the artwork files are replaced.
 */
export const MEMBER_BANNER_TEMPLATES: MemberBannerTemplate[] = [
  { id: "maple", label: "Crimson Straw Hat", image: "/member-banners/banner-maple.svg?v=3" },
  { id: "sakura", label: "Stadium Night", image: "/member-banners/banner-sakura.svg?v=3" },
  { id: "ginkgo", label: "Neon Hacker", image: "/member-banners/banner-ginkgo.svg?v=4" },
];

export function isBannerThemeId(value: unknown): value is BannerThemeId {
  return value === "maple" || value === "sakura" || value === "ginkgo";
}

export function getBannerTemplate(id: BannerThemeId | null | undefined): MemberBannerTemplate | null {
  if (!id) return null;
  return MEMBER_BANNER_TEMPLATES.find((t) => t.id === id) ?? null;
}
