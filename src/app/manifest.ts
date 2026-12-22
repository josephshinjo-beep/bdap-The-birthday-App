import type { MetadataRoute } from "next";
import { APP_VERSION } from "@/lib/version";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "bdap — the birthday app",
    short_name: "bdap",
    description: "Secret class birthday reminders, surprise greeting walls, gift polls, and UPI chip-ins.",
    start_url: "/rooms",
    scope: "/",
    // Open in-scope links (e.g. Try now on bdap.surf) in the installed
    // PWA instead of a browser tab, where the platform supports it.
    ...({ handle_links: "preferred" } as Record<string, string>),
    ...({ launch_handler: { client_mode: "navigate-existing" } } as Record<string, unknown>),
    // Lets the page confirm install via navigator.getInstalledRelatedApps().
    ...({
      related_applications: [{ platform: "webapp", url: "https://app.bdap.surf/manifest.webmanifest" }],
      prefer_related_applications: false,
    } as Record<string, unknown>),
    // Non-standard but harmless: lets tooling/users read the PWA version.
    ...({ version: APP_VERSION } as Record<string, string>),
    display: "standalone",
    orientation: "portrait",
    categories: ["social", "lifestyle", "education"],
    background_color: "#fff8ec",
    theme_color: "#2a1f4f",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
