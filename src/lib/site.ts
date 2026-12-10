import type { Metadata } from "next";

// The one public address of the site. Canonicals, the sitemap, robots.txt and
// structured data all use it, so Google sees a single host: https://www.bdap.surf
// (bdap.surf redirects here at Vercel).
export const SITE_URL = "https://www.bdap.surf";
export const SITE_HOST = "www.bdap.surf";
export const SITE_NAME = "bdap";
export const SITE_ALTERNATE_NAMES = ["bdap.surf", "bdap — the birthday app", "bdap birthday app"] as const;
export const SUPPORT_EMAIL = "support@bdap.surf";
export const CONTACT_EMAILS = ["abhi@bdap.surf", "joseph@bdap.surf"] as const;

export const SITE_TITLE = "bdap — class birthday reminders, greeting walls & UPI chip-ins";
export const SHARE_DESCRIPTION =
  "bdap (bdap.surf) is a free birthday app for college classes and friend groups — secret evening-before reminders, surprise birthday walls, gift polls, and UPI chip-ins.";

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

/** Public homepage FAQ items shared between the visible accordion and FAQPage JSON-LD. */
export const HOME_FAQ = [
  {
    q: "What is bdap?",
    a: "bdap (bdap.surf) is a free birthday app for college classes, hostels, clubs, and friend groups. It acts as a secret birthday tracker, hosts a surprise greeting wall, and helps everyone chip in for gifts over UPI.",
  },
  {
    q: "How do I join my class or friend group?",
    a: "Get the 6-letter room code from your moderator and request to join. They approve real classmates so the room stays private.",
  },
  {
    q: "When do birthday reminders arrive?",
    a: "Everyone else gets a secret birthday reminder the evening before and the morning of the birthday via push notifications and email. The birthday person gets nothing until their wall opens.",
  },
  {
    q: "Can we make a surprise birthday wall and gift poll?",
    a: "Yes. Classmates can post wishes and photos on a secret birthday greeting wall and vote on gift polls ahead of time. The birthday person only sees the wall once their birthday begins.",
  },
  {
    q: "How do UPI birthday gift chip-ins work?",
    a: "Unwrap the gift, pay your equal share to the moderator's UPI ID with any UPI app, and tap I've paid. A moderator confirms each payment.",
  },
  {
    q: "Who sees my birthday and payment details?",
    a: "Classmates only see your birth day and month, never your birth year. Only room moderators see who has paid; everyone else sees the class total.",
  },
  {
    q: "Can we split other class or trip costs over UPI?",
    a: "Yes. College trips, farewells, printouts, cake collections, anything — everyone pays an equal share over UPI.",
  },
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
    openGraph: { ...OPEN_GRAPH, title: fullTitle, description, url: path },
    twitter: { card: "summary_large_image", title: fullTitle, description },
  };
}
