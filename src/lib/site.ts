import type { Metadata } from "next";

// The one public address of the PWA app. Canonicals, the sitemap, robots.txt and
// email links all use it, so search engines and browsers see https://app.bdap.surf
// (the separate marketing landing page lives at https://bdap.surf).
export const SITE_URL = "https://app.bdap.surf";
export const SITE_HOST = "app.bdap.surf";
export const SITE_NAME = "bdap";
export const SUPPORT_EMAIL = "support@bdap.surf";
export const CONTACT_EMAILS = ["abhi@bdap.surf", "joseph@bdap.surf"] as const;

export const SITE_TITLE = "bdap — class birthday reminders, greeting walls & UPI chip-ins";
export const SHARE_DESCRIPTION =
  "bdap is a free birthday app at app.bdap.surf for college classes and friend groups — secret evening-before reminders, surprise birthday walls, gift polls, and UPI chip-ins.";

/** Search phrases users look for across brand, class reminders, greeting walls, and UPI gift splits. */
export const SITE_KEYWORDS = [
  "bdap",
  "bdap.surf",
  "bdap birthday app",
  "the birthday app",
  "class birthday reminder app",
  "college birthday reminder",
  "student birthday tracker",
  "secret birthday reminder app",
  "birthday reminder for friend group",
  "hostel birthday tracker",
  "surprise birthday wall",
  "online birthday greeting wall",
  "secret birthday card for classmate",
  "group birthday wishes board",
  "birthday gift poll app",
  "UPI birthday gift split",
  "birthday gift chip in app",
  "collect birthday gift money UPI",
  "college group expense split UPI",
  "class trip expense split UPI",
  "private birthday reminder without birth year",
] as const;

/** Open Graph fields every page shares (each page adds its own url where it's indexable). */
export const OPEN_GRAPH = {
  type: "website",
  siteName: SITE_NAME,
  locale: "en_IN",
  title: SITE_TITLE,
  description: SHARE_DESCRIPTION,
} as const;

/** Builds consistent SEO, canonical, and social metadata for indexable public pages. */
export function publicPageMetadata({
  title,
  description,
  path,
  keywords,
}: {
  title: string;
  description: string;
  path: string;
  keywords?: readonly string[];
}): Metadata {
  const fullTitle = `${title} · ${SITE_NAME}`;
  return {
    title,
    description,
    keywords: keywords ? [...keywords] : [...SITE_KEYWORDS],
    alternates: { canonical: path },
    robots: { index: true, follow: true },
    openGraph: { ...OPEN_GRAPH, title: fullTitle, description, url: path, images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: ["/opengraph-image.png"] },
  };
}
