import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";
import { fontVariables } from "@/styles/fonts";
import "./globals.css";

import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  // Always the canonical host, whichever address served the page (bdap.surf, the vercel.app alias).
  metadataBase: new URL(SITE_URL),
  title: { default: "bdap — the birthday app", template: "%s · bdap" },
  description: "Secret birthday reminders and UPI chip-ins for your class. The birthday person never finds out.",
  applicationName: "bdap",
  appleWebApp: { capable: true, title: "bdap", statusBarStyle: "default" },
  icons: {
    // favicon.ico is picked up from src/app automatically; the SVG is for modern browsers.
    icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }],
    apple: { url: "/icons/icon-180.png", sizes: "180x180" },
  },
  openGraph: {
    title: "bdap — the birthday app",
    description: "Secret birthday reminders and UPI chip-ins for your class.",
    type: "website",
  },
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
