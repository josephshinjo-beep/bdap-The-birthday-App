import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";
import { fontVariables } from "@/styles/fonts";
import "./globals.css";

import { OPEN_GRAPH, SHARE_DESCRIPTION, SITE_KEYWORDS, SITE_TITLE, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  // Always the canonical host, whichever address served the page (app.bdap.surf, the vercel.app alias).
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: "%s · bdap" },
  description: SHARE_DESCRIPTION,
  applicationName: "bdap",
  keywords: [...SITE_KEYWORDS],
  appleWebApp: { capable: true, title: "bdap", statusBarStyle: "default" },
  icons: {
    // favicon.ico is picked up from src/app automatically; PNG + SVG give crawlers and browsers stable URLs.
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon.svg", type: "image/svg+xml" },
    ],
    apple: { url: "/icons/icon-180.png", sizes: "180x180" },
  },
  openGraph: OPEN_GRAPH,
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SHARE_DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: "#fff8ec",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${fontVariables} antialiased`}>
      <body className="min-h-dvh flex flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 btn btn-sm">
          Skip to content
        </a>
        <Providers>
          <Suspense fallback={<div className="h-[61px] border-b border-line" />}>
            <Header />
          </Suspense>
          {children}
        </Providers>
      </body>
    </html>
  );
}
