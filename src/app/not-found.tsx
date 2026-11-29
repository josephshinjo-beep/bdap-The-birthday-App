import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/ui";

// Next adds noindex to 404 pages itself.
export const metadata: Metadata = { title: "Page not found" };

// Served with a real 404 status for any unknown URL.
export default function NotFound() {
  return (
    <Page>
      <h1 className="a-h mt-6">This page doesn&apos;t exist</h1>
      <p className="a-sub">The link may be old, or the room was deleted.</p>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <Link href="/" className="btn">
          Go to the homepage
        </Link>
        <Link href="/join" className="btn-secondary">
          Join your class room
        </Link>
      </div>
    </Page>
  );
}
