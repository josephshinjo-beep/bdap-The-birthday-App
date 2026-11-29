import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Crawl the public homepage; keep crawlers out of the API and private areas.
// /join, /create and /login stay crawlable on purpose: they carry noindex, and a
// crawler must be able to fetch a page to see its noindex and drop it.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/admin", "/dashboard", "/rooms", "/me", "/onboarding", "/auth/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
