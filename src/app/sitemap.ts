import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Only pages worth indexing. Everything else is private (rooms, profile) or a
// sign-in step (/join, /create, /login) and carries noindex.
// lastModified is the generation time: these pages are part of the app bundle,
// so a fresh deploy is the honest "last changed" signal available here.

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/how-it-works`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/privacy`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
  ];
}
