// JSON-LD for the homepage (server-rendered, so crawlers read it in the raw HTML).
// Only facts that are true today: no ratings, reviews or prices beyond "free".
import { HOME_FAQ, SHARE_DESCRIPTION, SITE_ALTERNATE_NAMES, SITE_KEYWORDS, SITE_NAME, SITE_URL } from "@/lib/site";

const data = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      alternateName: [...SITE_ALTERNATE_NAMES],
      url: `${SITE_URL}/`,
      logo: { "@type": "ImageObject", url: `${SITE_URL}/icons/icon-512.png`, width: 512, height: 512 },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      alternateName: [...SITE_ALTERNATE_NAMES],
      url: `${SITE_URL}/`,
      inLanguage: "en-IN",
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: SITE_NAME,
      alternateName: [...SITE_ALTERNATE_NAMES],
      url: `${SITE_URL}/`,
      description: SHARE_DESCRIPTION,
      keywords: SITE_KEYWORDS.join(", "),
      applicationCategory: "LifestyleApplication",
      operatingSystem: "Any (web app; installs on Android, iOS and desktop)",
      browserRequirements: "Requires JavaScript",
      featureList: [
        "Secret evening-before and morning-of birthday reminders",
        "Private class, hostel, and friend rooms with 6-letter invite codes",
        "Surprise birthday greeting wall with notes, photos, and gift polls",
        "Equal-share UPI gift chip-ins and class expense splits",
        "Birth year hidden from classmates (day and month only)",
      ],
      inLanguage: "en-IN",
      image: `${SITE_URL}/opengraph-image.png`,
      offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: HOME_FAQ.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: {
          "@type": "Answer",
          text: item.a,
        },
      })),
    },
  ],
};

export function StructuredData() {
  // JSON.stringify can't produce "</script>" from these constant strings, but escape "<" anyway.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
