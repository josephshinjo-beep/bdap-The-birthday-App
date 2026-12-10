import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Only pages worth indexing. Everything else is private (rooms, profile) or a
// sign-in step (/join, /create, /login) and carries noindex.
// Update HOME_UPDATED when the homepage's content changes.
const HOME_UPDATED = new Date("2026-12-10");

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, lastModified: HOME_UPDATED, changeFrequency: "monthly", priority: 1 },
    { url: `${SITE_URL}/how-it-works`, lastModified: HOME_UPDATED, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/privacy`, lastModified: HOME_UPDATED, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: HOME_UPDATED, changeFrequency: "yearly", priority: 0.3 },
  ];
}
