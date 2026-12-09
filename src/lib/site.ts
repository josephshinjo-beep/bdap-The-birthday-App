// The one public address of the site. Canonicals, the sitemap, robots.txt and
// structured data all use it, so Google sees a single host: https://www.bdap.surf
// (bdap.surf redirects here at Vercel).
export const SITE_URL = "https://www.bdap.surf";
export const SITE_HOST = "www.bdap.surf";
export const SITE_NAME = "bdap";
export const SUPPORT_EMAIL = "support@bdap.surf";
export const CONTACT_EMAILS = ["abhi@bdap.surf", "joseph@bdap.surf"] as const;

export const SITE_TITLE = "bdap — class birthday reminders and UPI chip-ins";
export const SHARE_DESCRIPTION = "Secret birthday reminders and UPI chip-ins for your class. The birthday person never finds out.";

/** Open Graph fields every page shares (each page adds its own url where it's indexable). */
export const OPEN_GRAPH = {
  type: "website",
  siteName: SITE_NAME,
  locale: "en_IN",
  title: SITE_TITLE,
  description: SHARE_DESCRIPTION,
} as const;
