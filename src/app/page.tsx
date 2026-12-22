import { redirect } from "next/navigation";

// Reads ?install=1, so this redirect must run per-request, not prerender.
export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ install?: string }>;
}) {
  const { install } = await searchParams;
  // Landing "Download now" arrives as /?install=1 — keep the intent through
  // the redirect so the install takeover can show on /rooms (or over /login).
  redirect(install === "1" ? "/rooms?install=1" : "/rooms");
}
