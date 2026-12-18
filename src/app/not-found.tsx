import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/ui";

// Next adds noindex to 404 pages itself.
export const metadata: Metadata = { title: "Page not found" };

// Served with a real 404 status for any unknown URL.
export default function NotFound() {
  return (
    <Page>
      <span className="pill pill-sun mt-6 self-start">404</span>
      <h1 className="a-h">This page doesn&apos;t exist</h1>
      <p className="a-sub">The link may be old, or the room was deleted.</p>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <a href="https://bdap.surf" className="btn">
          bdap home
        </a>
        <Link href="/how-it-works" className="btn-secondary">
          How it works
        </Link>
        <Link href="/rooms" className="btn-secondary">
          My rooms
        </Link>
        <Link href="/join" className="btn-secondary">
          Join with a code
        </Link>
      </div>
    </Page>
  );
}
