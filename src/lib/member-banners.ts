export type BuiltinBannerThemeId = "maple" | "sakura" | "ginkgo";
/** Stored value: a builtin id, or `custom:<slug>` for admin-uploaded banners. */
export type BannerThemeId = BuiltinBannerThemeId | `custom:${string}`;

export interface MemberBannerTemplate {
  id: BannerThemeId;
  label: string;
  image: string;
  custom?: boolean;
}

/**
 * Profile banner templates. The builtin ids (maple/sakura/ginkgo) are the
 * stored database values and stay unchanged; only the display labels follow
 * the current artwork (Crimson Straw Hat / Stadium Night / Neon Hacker).
 * Custom banners are uploaded in admin.bdap.surf, stored in the public
 * Supabase `member-banners` bucket at <slug>, and listed in the
 * `custom_banners` table. A banner only exists for accounts the owner
 * enables in the database by setting `profiles.banner_theme`.
 *
 * The `?v=` version is the cache-buster for builtin artwork. Custom slugs
 * are unique per upload, so they never serve stale artwork.
 */
export const MEMBER_BANNER_TEMPLATES: MemberBannerTemplate[] = [
  { id: "maple", label: "Crimson Straw Hat", image: "/member-banners/banner-maple.svg?v=3" },
  { id: "sakura", label: "Stadium Night", image: "/member-banners/banner-sakura.svg?v=3" },
  { id: "ginkgo", label: "Neon Hacker", image: "/member-banners/banner-ginkgo.svg?v=4" },
];

const CUSTOM_BANNER_RE = /^custom:[a-z0-9][a-z0-9-]{1,39}$/;

export function isBannerThemeId(value: unknown): value is BannerThemeId {
  return (
    value === "maple" ||
    value === "sakura" ||
    value === "ginkgo" ||
    (typeof value === "string" && CUSTOM_BANNER_RE.test(value))
  );
}

export function customBannerImage(slug: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return `${base}/storage/v1/object/public/member-banners/${slug}`;
}

export function getBannerTemplate(id: BannerThemeId | null | undefined): MemberBannerTemplate | null {
  if (!id) return null;
  const builtin = MEMBER_BANNER_TEMPLATES.find((t) => t.id === id);
  if (builtin) return builtin;
  if (CUSTOM_BANNER_RE.test(id)) {
    const slug = id.slice("custom:".length);
    return { id, label: "Custom banner", image: customBannerImage(slug), custom: true };
  }
  return null;
}
